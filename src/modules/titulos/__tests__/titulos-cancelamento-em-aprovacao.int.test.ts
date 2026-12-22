// S5.2 · POST /titulos/:id/cancelar com título em aprovação (docs/04 P12; D57, D60; RN-05, RN-08,
// RN-17, RN-18): a solicitação pendente encerra `cancelada` na mesma transação, com auditoria e evento;
// recusa, falha e corrida nunca deixam título e solicitação contando histórias diferentes.
import { afterAll, describe, expect, it } from 'vitest';
import {
  criarMembro as criarAprovador,
  decidir,
  inserirRegra,
  inserirSolicitacao,
  mudarSolicitacao,
  pendenteDe,
  porPapel,
  porPessoas,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import {
  app as poolDoApp,
  comoApp,
  comoDonoEmTransacao,
  dono,
  encerrarPools,
  esperarBloqueio,
  esperarQuemEspera,
  iniciarComo,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { EstadoRepository } from '../../../infra/transicoes/estado.repository.js';
import { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { EventoDeDominio, PublicadorDeEventos } from '../../../infra/transicoes/portas.js';
import { TABELAS_COM_ESTADO } from '../../../infra/transicoes/tabelas-com-estado.js';
import { SolicitacoesRepository } from '../../aprovacoes/repositories/solicitacoes.repository.js';
import { SolicitacoesService } from '../../aprovacoes/services/solicitacoes.service.js';
import { banco, encerrarTudo, entrar } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { TituloMapper } from '../mappers/titulo.mapper.js';
import { ParcelasRepository } from '../repositories/parcelas.repository.js';
import { TitulosRepository } from '../repositories/titulos.repository.js';
import { CancelamentoDeTituloService } from '../services/cancelamento-de-titulo.service.js';
import {
  adminDa,
  atual,
  cancelamentoQueFalha,
  cancelar,
  cancelarOk,
  cenaDoCancelamento,
  eventosDoTitulo,
  FALHA_FORCADA,
  MOTIVO,
} from './apoio-de-cancelamento.js';
import { auditoriasDaEdicao, type CenaComTitulo, gravadoDo, recusaDe } from './apoio-de-edicao.js';
import type { Titulo } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
  await encerrarTudo();
});

const APROVADO_EM = '2027-01-02T10:00:00.000Z';
const NAO_PENDENTE = { code: '42501', message: 'aprovacao_decisoes: a solicitação não está pendente' };

interface Solicitacao {
  readonly id: string;
  readonly numero: number;
  readonly status: string;
  readonly nivel: number | null;
  readonly versao: number;
  readonly decisoes: number;
}

async function solicitacoesDo(tituloId: string): Promise<Solicitacao[]> {
  const { rows } = await dono.query<Solicitacao>(
    `select s.id, s.numero, s.status, s.nivel_atual as nivel, s.versao,
            (select count(*)::int from aprovacao_decisoes d where d.solicitacao_id = s.id) as decisoes
       from solicitacoes_aprovacao s where s.titulo_id = $1 order by s.numero`,
    [tituloId],
  );
  return rows;
}

/** Auditorias `aprovacao.cancelar` de todas as solicitações do título. */
async function cancelamentosAuditados(tituloId: string): Promise<number> {
  const { rowCount } = await dono.query(
    `select 1 from auditoria_logs where acao = 'aprovacao.cancelar'
        and entidade_id in (select id from solicitacoes_aprovacao where titulo_id = $1)`,
    [tituloId],
  );
  return rowCount ?? -1;
}

interface EmAprovacao {
  readonly cena: CenaComTitulo;
  readonly t: Titulo;
  readonly solicitacaoId: string;
  readonly aprovadorId: string;
}

/** O T1 (R$ 1.000,00 em 3) em aprovação, no nível 1. */
async function emAprovacao(): Promise<EmAprovacao> {
  const cena = await cenaDoCancelamento();
  await levarTituloA(cena.t.id, 'aguardando_aprovacao');
  const { id: solicitacaoId, aprovadorId } = await pendenteDe(cena.t.id);
  return { cena, t: await atual(cena, cena.t.id), solicitacaoId, aprovadorId };
}

/** Tudo o que não pode mudar: título, parcelas, rateio, solicitações, auditoria e eventos. */
async function retratoDe(e: EmAprovacao): Promise<unknown> {
  return {
    titulo: await gravadoDo(e.t.id),
    solicitacoes: await solicitacoesDo(e.t.id),
    auditorias: [await auditoriasDaEdicao(e.t.id), await auditoriasDaEdicao(e.solicitacaoId)],
    eventos: [await eventosDoTitulo(e.t.id), await eventosDoTitulo(e.solicitacaoId)],
  };
}

const pedidoDe = (t: Titulo): { id: string; corpo: object } => ({
  id: t.id,
  corpo: { versao: t.versao, justificativa: MOTIVO },
});

describe('Cancelar em aprovação (D57, D60; RN-05, RN-18)', () => {
  it('RN-05: título e parcelas cancelados; solicitação cancelada, versão +1 e mesmo nível', async () => {
    const e = await emAprovacao();

    const depois = await cancelarOk(e.cena, e.t);

    expect(depois.parcelas.map((p) => p.status)).toEqual(['cancelada', 'cancelada', 'cancelada']);
    expect(await solicitacoesDo(e.t.id)).toEqual([
      { id: e.solicitacaoId, numero: 1, status: 'cancelada', nivel: 1, versao: 2, decisoes: 0 },
    ]);
  });

  it('RN-18: uma auditoria aprovacao.cancelar em nome de quem cancelou e um evento, no mesmo COMMIT', async () => {
    const e = await emAprovacao();

    await cancelarOk(e.cena, e.t);

    const doTitulo = (await auditoriasDaEdicao(e.t.id)).find((a) => a.acao === 'titulo.cancelar');
    expect(doTitulo).toBeDefined();
    expect(await auditoriasDaEdicao(e.solicitacaoId)).toEqual([
      {
        acao: 'aprovacao.cancelar',
        entidade_id: e.solicitacaoId,
        usuario_id: e.cena.ref.usuarioId,
        antes: { status: 'pendente', versao: 1 },
        depois: { status: 'cancelada', versao: 2, origem: 'sistema' },
        transacao: doTitulo?.transacao,
      },
    ]);
    expect(await eventosDoTitulo(e.solicitacaoId)).toEqual([
      {
        tipo: 'aprovacao.status_alterado',
        payload: { acao: 'cancelar', de: 'pendente', para: 'cancelada' },
      },
    ]);
  });

  it('RN-08: pendente no nível 2 com o nível 1 decidido → cancela e a decisão permanece', async () => {
    const cena = await cenaDoCancelamento();
    const organizacaoId = cena.ref.empresa;
    const tituloId = cena.t.id;
    const usuarioId = await criarAprovador(organizacaoId);
    const niveis = [porPessoas(1, 1, [usuarioId]), porPapel(2, 1, 'aprovador')];
    const regra = await inserirRegra({ organizacaoId, niveis });
    await comoDonoEmTransacao(async (c) => {
      const nova = { organizacaoId, tituloId, regra, motivo: 'alteracao' };
      const solicitacaoId = await inserirSolicitacao(nova, c);
      await c.query(`update titulos set status = 'aguardando_aprovacao' where id = $1`, [tituloId]);
      await decidir({ organizacaoId, solicitacaoId, usuarioId }, c);
      await mudarSolicitacao(solicitacaoId, 'nivel_atual = 2', c);
    });

    await cancelarOk(cena, await atual(cena, tituloId));

    expect(await solicitacoesDo(tituloId)).toMatchObject([
      { status: 'cancelada', nivel: 2, versao: 3, decisoes: 1 },
    ]);
  });

  it.each<[string, readonly (readonly [string, string | null])[]]>([
    ['aberto que nunca teve solicitação', []],
    ['aberto com a última aprovada', [['aberto', APROVADO_EM]]],
    [
      'aberto com a última dispensada',
      [
        ['aguardando_aprovacao', null],
        ['aberto', null],
      ],
    ],
    ['rejeitado', [['rejeitado', null]]],
  ])('D60: %s → 200; solicitações intactas e nenhuma aprovacao.cancelar', async (_caso, passos) => {
    const cena = await cenaDoCancelamento();
    for (const [status, aprovadoEm] of passos) await levarTituloA(cena.t.id, status, aprovadoEm);
    const antes = await solicitacoesDo(cena.t.id);
    expect(antes).toHaveLength(passos.length === 0 ? 0 : 1);

    await cancelarOk(cena, await atual(cena, cena.t.id));

    expect(await solicitacoesDo(cena.t.id)).toEqual(antes);
    expect(await cancelamentosAuditados(cena.t.id)).toBe(0);
  });
});

describe('Recusas com a solicitação pendente (RN-05, RN-17)', () => {
  it.each<[string, (t: Titulo) => object, readonly [number, string]]>([
    ['RN-17: sem justificativa', (t) => ({ versao: t.versao }), [422, 'justificativa_obrigatoria']],
    ['versão velha', (t) => ({ versao: t.versao - 1, justificativa: MOTIVO }), [409, 'estado_alterado']],
  ])('%s → recusado e nada muda', async (_caso, corpo, [status, codigo]) => {
    const e = await emAprovacao();
    const antes = await retratoDe(e);

    const resposta = await cancelar(e.cena, { id: e.t.id, corpo: corpo(e.t) });

    expect(recusaDe(resposta)).toMatchObject({ status, codigo });
    expect(await retratoDe(e)).toEqual(antes);
  });

  it('operador (sem titulos.cancelar) → 403 e nada muda', async () => {
    const e = await emAprovacao();
    const operador = await criarMembro(e.cena.ref.empresa, { papel: 'operador' });
    const sessao = await entrar(e.cena.app, operador.email);
    const antes = await retratoDe(e);

    const resposta = await cancelar(e.cena, { ...pedidoDe(e.t), sessao });

    expect(recusaDe(resposta)).toMatchObject({ status: 403, codigo: 'sem_permissao' });
    expect(await retratoDe(e)).toEqual(antes);
  });

  it('título de outra empresa → 404 e a solicitação dela segue pendente', async () => {
    const e = await emAprovacao();
    const minha = await cenaDoCancelamento();
    const antes = await retratoDe(e);

    const resposta = await cancelar(minha, pedidoDe(e.t));

    expect(recusaDe(resposta).status).toBe(404);
    expect(await retratoDe(e)).toEqual(antes);
  });

  it('RN-18: mesma Idempotency-Key → mesmo 200, sem segunda auditoria nem evento', async () => {
    const e = await emAprovacao();
    const pedido = { ...pedidoDe(e.t), chave: novaChave('titulos') };

    const primeira = await cancelar(e.cena, pedido);
    const depoisDaPrimeira = await retratoDe(e);
    const segunda = await cancelar(e.cena, pedido);

    expect([primeira.status, segunda.status]).toEqual([200, 200]);
    expect(segunda.body).toEqual(primeira.body);
    expect(await cancelamentosAuditados(e.t.id)).toBe(1);
    expect(await retratoDe(e)).toEqual(depoisDaPrimeira);
  });
});

/** Outbox que grava o evento da solicitação e falha: depois de título, parcelas e solicitação. */
class OutboxQueFalhaNaSolicitacao implements PublicadorDeEventos<Tx> {
  private readonly real = new OutboxPublisher();

  async publicar(tx: Tx, evento: EventoDeDominio): Promise<void> {
    await this.real.publicar(tx, evento);
    if (evento.tipo === 'aprovacao.status_alterado') throw new Error(FALHA_FORCADA);
  }

  async publicarLote(tx: Tx, eventos: readonly EventoDeDominio[]): Promise<void> {
    await this.real.publicarLote(tx, eventos);
  }
}

function falhaAoEncerrarASolicitacao(): CancelamentoDeTituloService {
  const estados = new EstadoRepository(TABELAS_COM_ESTADO);
  const executor = new ExecutorDeTransicao(estados, new Auditor(), new OutboxQueFalhaNaSolicitacao());
  return new CancelamentoDeTituloService({
    banco,
    titulos: new TitulosRepository(),
    parcelas: new ParcelasRepository(),
    solicitacoes: new SolicitacoesService(new SolicitacoesRepository(), executor, new Auditor()),
    executor,
    fuso: new FusoDaEmpresaRepository(),
    mapper: new TituloMapper(),
    agora: () => new Date(),
  });
}

describe('Atomicidade (RN-18)', () => {
  it.each<[string, () => CancelamentoDeTituloService]>([
    ['nas parcelas', cancelamentoQueFalha],
    ['ao encerrar a solicitação, depois das parcelas', falhaAoEncerrarASolicitacao],
  ])('falha %s → título, parcelas e solicitação intactos, nada auditado', async (_caso, montar) => {
    const e = await emAprovacao();
    const antes = await retratoDe(e);

    const cancelamento = montar().cancelar({
      ator: adminDa(e.cena),
      id: e.t.id,
      entrada: { versao: e.t.versao, justificativa: MOTIVO },
      origem: { ip: null, userAgent: null, requestId: null },
    });

    await expect(cancelamento).rejects.toThrow(FALHA_FORCADA);
    expect(await retratoDe(e)).toEqual(antes);
  });
});

const erroOuNulo = async (operacao: Promise<unknown>): Promise<unknown> =>
  operacao.then(
    () => null,
    (erro: unknown) => erro,
  );

describe('Corridas (D57 b, RN-08)', () => {
  it('cancelar × cancelar → um 200 e um 409; uma só aprovacao.cancelar', async () => {
    const e = await emAprovacao();

    const respostas = await Promise.all([cancelar(e.cena, pedidoDe(e.t)), cancelar(e.cena, pedidoDe(e.t))]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await cancelamentosAuditados(e.t.id)).toBe(1);
    expect(await solicitacoesDo(e.t.id)).toMatchObject([{ status: 'cancelada', versao: 2 }]);
  });

  it('cancelar × decidir soltos → o cancelamento conclui; a decisão entra antes ou é recusada', async () => {
    const e = await emAprovacao();
    const quem = { organizacaoId: e.cena.ref.empresa, usuarioId: e.aprovadorId };
    const decisao = comoApp(quem, async (c) => decidir({ ...quem, solicitacaoId: e.solicitacaoId }, c));

    const [resposta, erro] = await Promise.all([cancelar(e.cena, pedidoDe(e.t)), erroOuNulo(decisao)]);

    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    if (erro !== null) expect(erro).toMatchObject(NAO_PENDENTE);
    expect(await solicitacoesDo(e.t.id)).toMatchObject([
      { status: 'cancelada', versao: 2, decisoes: erro === null ? 1 : 0 },
    ]);
  });

  it('decisão que não travou o título antes, no meio do cancelamento → sem 40P01: 200 e decisão recusada', async () => {
    const e = await emAprovacao();
    const quem = { organizacaoId: e.cena.ref.empresa, usuarioId: e.aprovadorId };
    const pausa = await dono.connect();
    const decisor = await poolDoApp.connect();
    const pidDe = async (c: typeof pausa): Promise<number> =>
      (await c.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]?.pid ?? 0;
    try {
      // A rota trava o título e para nas parcelas, que a pausa segura.
      await pausa.query('begin');
      await pausa.query('select 1 from parcelas where titulo_id = $1 for update', [e.t.id]);
      const cancelamento = cancelar(e.cena, pedidoDe(e.t));
      await esperarQuemEspera(await pidDe(pausa));
      // A decisão pega KEY SHARE na solicitação (FK) e para no título, que é da rota.
      await iniciarComo(decisor, quem);
      const pid = await pidDe(decisor);
      const decisao = erroOuNulo(decidir({ ...quem, solicitacaoId: e.solicitacaoId }, decisor));
      await esperarBloqueio(pid);
      await pausa.query('commit');

      const [resposta, erro] = await Promise.all([cancelamento, decisao]);

      expect(erro).toMatchObject(NAO_PENDENTE);
      expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    } finally {
      pausa.release(true);
      decisor.release(true);
    }
    expect(await solicitacoesDo(e.t.id)).toMatchObject([{ status: 'cancelada', versao: 2, decisoes: 0 }]);
    expect(await cancelamentosAuditados(e.t.id)).toBe(1);
  });
});
