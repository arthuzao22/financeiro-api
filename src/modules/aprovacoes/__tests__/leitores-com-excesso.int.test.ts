// S6.4c2 (QA) · os leitores com um excesso de multa e juros gravado de verdade (D72, D74 d, D75): ele aparece
// no histórico e, pendente, na fila de quem o decide (S6.4d1), e nunca passa pela aprovação do título, nem no
// reenvio ou no alcance das regras.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  EM_APROVACAO,
  editadoPor,
  mudarTitulo,
  sessaoDe,
} from '../../../infra/db/__tests__/cena-de-aprovacao.js';
import {
  aprovarPor,
  comExcesso,
  type SemPedido,
  solicitacoesDo,
} from '../../../infra/db/__tests__/cena-de-excesso.js';
import {
  inserirExcesso,
  inserirRegra,
  mudarSolicitacao,
  porPessoas,
  type RegraDoCenario,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import {
  comoApp,
  dono,
  encerrarPools,
  type Executor,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import {
  corrigirValor,
  dispensado,
  recusaDoReenvio,
  SEM_REGRA,
  voltaParaAprovacao,
} from '../../titulos/__tests__/apoio-de-reenvio.js';
import { parcelaEm } from '../../titulos/__tests__/apoio-de-edicao.js';
import type { Titulo } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  CentralDeAprovacoesRepository,
  type ResumoDasPendentes,
} from '../repositories/central-de-aprovacoes.repository.js';
import { SolicitacoesRepository } from '../repositories/solicitacoes.repository.js';
import { TitulosNoDestinoRepository } from '../repositories/titulos-no-destino.repository.js';
import { historicoDe, idsNaCentral } from './apoio-da-central.js';
import { type MesaDaArvore, mesaDaArvore, naFolha, pendenteNaFolha } from './apoio-de-alcance.js';
import { aprovar, ok, rejeitar, tituloAgora } from './apoio-de-decisoes.js';
import { mudandoSoOExcesso } from './apoio-de-excesso.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Uma empresa e um app no arquivo todo: os logins contam por IP e por app. */
let m: MesaDaArvore;
/** Outra regra, sem condições: o retrato do excesso não se confunde com o da normal. */
let regraDoExcesso: RegraDoCenario;

beforeAll(async () => {
  m = await mesaDaArvore('categoria');
  const niveis = [porPessoas(1, 1, [m.davi.usuarioId])];
  regraDoExcesso = await inserirRegra({ organizacaoId: m.ref.empresa, nome: 'Regra do excesso', niveis });
});

type DoExcesso = Pick<SemPedido, 'organizacaoId' | 'tituloId' | 'parcelaId' | 'regra'>;

const excessoDe = (t: Titulo): DoExcesso => ({
  organizacaoId: m.ref.empresa,
  tituloId: t.id,
  parcelaId: parcelaEm(t, 0).id,
  regra: regraDoExcesso,
});

/** Bia pede o excesso da parcela única. */
async function pedidoDaBia(t: Titulo, numero: number): Promise<string> {
  const { usuarioId } = m.bia;
  return comoApp(sessaoDe({ organizacaoId: m.ref.empresa }, usuarioId), async (x) =>
    inserirExcesso({ ...excessoDe(t), numero, solicitantes: [usuarioId] }, x),
  );
}

const davi = (): { usuarioId: string; papel: 'aprovador' } => ({
  usuarioId: m.davi.usuarioId,
  papel: 'aprovador',
});

/** O que Davi, que decide o excesso, vê na central e no resumo diário. */
async function filaDoDavi(): Promise<{ readonly ids: string[]; readonly resumo: ResumoDasPendentes }> {
  const consulta = { organizacaoId: m.ref.empresa, leitor: davi() };
  const resumo = await banco.comSistema(async (tx) =>
    new CentralDeAprovacoesRepository().resumir(tx, consulta),
  );
  return { ids: await idsNaCentral(m, m.davi), resumo };
}

/** Um valor por título: dois iguais no mesmo dia são recusados como possível duplicidade (RN-07b). */
async function aprovadoPelaAna(valor: string): Promise<Titulo> {
  const t = await pendenteNaFolha(m, valor);
  const [normal] = await historicoDe(m, m.caio, t.id);
  await ok(aprovar(m, normal?.id ?? '', m.ana));
  return tituloAgora(m, t.id);
}

const motivos = async (t: Titulo): Promise<unknown[]> =>
  (await historicoDe(m, m.davi, t.id)).map((s) => [s.numero, s.status, s.motivo, s.regra?.nome]);

describe('excesso com número maior que o da normal aprovada', () => {
  it('pendente, entra na fila de quem decide; aprovado, sai; do título só muda o excesso e o histórico o mostra', async () => {
    const t = await aprovadoPelaAna('9000.00');
    expect(t.aprovacao).toMatchObject({ situacao: 'aprovada', regra: { id: m.regra.id } });
    const fila = await filaDoDavi();
    const normal = [1, 'aprovada', 'criacao', m.regra.nome];

    const solicitacaoId = await pedidoDaBia(t, 2);
    const pendente = { solicitacaoId, teto: '60.00' };
    expect(await tituloAgora(m, t.id)).toEqual(mudandoSoOExcesso(t, { pendente }));
    const comExcessoPendente = await filaDoDavi();
    expect(comExcessoPendente.ids).toEqual([...fila.ids, solicitacaoId]);
    expect(comExcessoPendente.resumo.quantas).toBe(fila.resumo.quantas + 1);
    expect(await motivos(t)).toEqual([[2, 'pendente', 'excesso_na_baixa', 'Regra do excesso'], normal]);

    await aprovarPor({ organizacaoId: m.ref.empresa, solicitacaoId }, m.davi.usuarioId);
    expect(await tituloAgora(m, t.id)).toEqual(mudandoSoOExcesso(t, { tetoAprovado: '60.00' }));
    expect(await filaDoDavi()).toEqual(fila);
    expect(await motivos(t)).toEqual([[2, 'aprovada', 'excesso_na_baixa', 'Regra do excesso'], normal]);
  });

  it('D75: título que nunca passou por aprovação continua sem aprovação', async () => {
    const t = await naFolha(m, '4000.00');
    expect(t.aprovacao).toBeNull();
    const pendente = { solicitacaoId: await pedidoDaBia(t, 1), teto: '60.00' };
    expect(await tituloAgora(m, t.id)).toEqual(mudandoSoOExcesso(t, { pendente }));
    expect(await motivos(t)).toEqual([[1, 'pendente', 'excesso_na_baixa', 'Regra do excesso']]);
  });
});

describe('SolicitacoesRepository.travarPendente', () => {
  const repositorio = new SolicitacoesRepository();

  it('só o excesso pendente → null', async () => {
    const c = await comExcesso();
    const ator = { organizacaoId: c.organizacaoId, usuarioId: c.ana };
    expect(await banco.comTenant(ator, async (tx) => repositorio.travarPendente(tx, c))).toBeNull();
  });

  it('normal e excesso na mesma transação → a normal; os dois juntos o banco não grava', async () => {
    const c = await comExcesso();
    const { id: regraId, nome = '', niveis } = c.regra;
    const nova = {
      ...{ id: randomUUID(), organizacaoId: c.organizacaoId, tituloId: c.tituloId, regraId },
      retrato: { id: regraId, nome, niveis: niveis.map((n) => ({ ...n })) },
      motivo: 'alteracao' as const,
    };
    let travada: unknown;
    const gravar = banco.comTenant({ organizacaoId: c.organizacaoId, usuarioId: c.usuarioId }, async (tx) => {
      await repositorio.inserir(tx, nova);
      travada = await repositorio.travarPendente(tx, c);
    });
    await expect(gravar).rejects.toThrow('o status do título não combina');
    expect(travada).toEqual({ id: nova.id, versao: 1 });
    expect(await solicitacoesDo(c.tituloId)).toEqual(['1 pendente']);
  });
});

/** Outra solicitação normal, com o retrato inteiro da primeira. */
async function outraNormal(t: Titulo, x: Executor): Promise<string> {
  const id = randomUUID();
  await x.query(
    `insert into solicitacoes_aprovacao (id, organizacao_id, titulo_id, numero, regra_id, regra_snapshot,
                                         motivo, nivel_atual, status)
     select $1, organizacao_id, titulo_id, 2, regra_id, regra_snapshot, 'alteracao', 1, 'pendente'
       from solicitacoes_aprovacao where titulo_id = $2 and numero = 1`,
    [id, t.id],
  );
  return id;
}

/**
 * A única cena que o banco aceita: o excesso só nasce com o título aberto, então a normal (2) e o excesso (3)
 * abrem na mesma transação, e o excesso encerra antes de o título ir para a aprovação.
 */
async function emAprovacaoComExcesso(
  valor: string,
): Promise<{ readonly t: Titulo; readonly normal: string }> {
  const t = await aprovadoPelaAna(valor);
  const { usuarioId } = m.caio;
  const normal = await comoApp(sessaoDe({ organizacaoId: m.ref.empresa }, usuarioId), async (x) => {
    const id = await outraNormal(t, x);
    const excesso = await inserirExcesso({ ...excessoDe(t), numero: 3, solicitantes: [usuarioId] }, x);
    await mudarSolicitacao(excesso, `status = 'cancelada'`, x);
    await mudarTitulo(t.id, `${EM_APROVACAO}, ${editadoPor(usuarioId)}`, x);
    return id;
  });
  return { t: await tituloAgora(m, t.id), normal };
}

async function rejeitadoComExcesso(valor: string): Promise<Titulo> {
  const { t, normal } = await emAprovacaoComExcesso(valor);
  expect(t.aprovacao).toMatchObject({ situacao: 'pendente', regra: { id: m.regra.id } });
  await ok(rejeitar(m, normal, m.ana));
  expect(await solicitacoesDo(t.id)).toEqual(['1 aprovada', '2 rejeitada', '3 cancelada']);
  return tituloAgora(m, t.id);
}

const naRegraDaMesa = async (ativo: boolean): Promise<unknown> =>
  dono.query('update regras_aprovacao set ativo = $2 where id = $1', [m.regra.id, ativo]);

describe('excesso encerrado com número maior que o da normal rejeitada', () => {
  it('P-49: o alcance usa as condições da normal, e o reenvio abre outra normal', async () => {
    const t = await rejeitadoComExcesso('9100.00');
    expect(t).toMatchObject({ status: 'rejeitado', aprovacao: { situacao: 'rejeitada' } });
    const { empresa: organizacaoId, usuarioId } = m.ref;
    const noDestino = await banco.comTenant({ organizacaoId, usuarioId }, async (tx) =>
      new TitulosNoDestinoRepository().listar(tx, 'categoria', { organizacaoId, ids: [m.folha] }),
    );
    expect(noDestino).toEqual([{ destinoId: m.folha, citadosPelaRegra: [m.marketing] }]);
    await voltaParaAprovacao(m, t);
  });

  it('D67 d: sem regra ativa, o reenvio compara com a normal: recusa se ainda cabe, dispensa se não', async () => {
    const t = await rejeitadoComExcesso('9200.00');
    await naRegraDaMesa(false);
    try {
      expect(await recusaDoReenvio(m, t)).toBe(SEM_REGRA);
    } finally {
      await naRegraDaMesa(true);
    }
    await dispensado(m, await corrigirValor(m, t, '4000.00'));
  });
});
