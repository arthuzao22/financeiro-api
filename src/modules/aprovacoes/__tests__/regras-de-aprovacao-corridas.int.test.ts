// S5.3 · corridas, tetos e Idempotency-Key de /aprovacoes/regras (RN-18, D62 c): versão, 100 regras por
// empresa, 30 escritas por minuto e a alteração cruzando com uma solicitação que abre pela mesma regra.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import {
  inserirSolicitacao,
  porPapel,
  porPessoas,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
  esperarQuemEspera,
  type Executor,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, entrar } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { editarOk } from '../../titulos/__tests__/apoio-de-edicao.js';
import {
  alterar,
  alterarOk,
  auditoriasDa,
  type Cena,
  cenaDeRegras,
  cenaDeRegrasComTitulo,
  corpoDaRegra,
  criarOk,
  dePapel,
  dePessoas,
  encherDeAprovadores,
  encherDeRegras,
  gravadoNa,
  listar,
  obter,
  pessoa,
  postar,
  recusada,
  recusaDe,
  type Regra,
  regraDe,
} from './apoio-de-regras.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

function comStatus(respostas: readonly Response[], status: number): Response {
  const achada = respostas.find((resposta) => resposta.status === status);
  if (achada === undefined) throw new Error(`nenhuma resposta ${String(status)}`);
  return achada;
}

const statusDas = (respostas: readonly Response[]): number[] => respostas.map((r) => r.status).sort();

describe('Versão', () => {
  it('dois PATCH na mesma versão → 200 e 409; só os níveis do vencedor e uma auditoria', async () => {
    const cena = await cenaDeRegras();
    const { id } = await criarOk(cena);
    const corpos = [
      { versao: 1, nome: 'Um', niveis: [dePapel('admin_empresa'), dePapel('aprovador', 2)] },
      { versao: 1, nome: 'Outro', niveis: [dePapel('financeiro', 3)] },
    ];

    const respostas = await Promise.all(corpos.map(async (corpo) => alterar(cena, { id, corpo })));

    expect(statusDas(respostas)).toEqual([200, 409]);
    expect(recusaDe(comStatus(respostas, 409))).toMatchObject({
      codigo: 'estado_alterado',
      detalhes: { versao: 2 },
    });
    expect(await obter(cena, id)).toEqual(regraDe(comStatus(respostas, 200)));
    expect(await auditoriasDa(id)).toHaveLength(2);
  });

  it('PATCH que, juntos, inverteriam a faixa (mínimo 20 e máximo 15) → só um grava', async () => {
    const cena = await cenaDeRegras();
    const { id } = await criarOk(cena, { valorMinimo: '10.00' });

    const respostas = await Promise.all([
      alterar(cena, { id, corpo: { versao: 1, valorMinimo: '20.00' } }),
      alterar(cena, { id, corpo: { versao: 1, valorMaximo: '15.00' } }),
    ]);

    expect(statusDas(respostas)).toEqual([200, 409]);
    expect(await obter(cena, id)).toEqual(regraDe(comStatus(respostas, 200)));
  });
});

const UM_NIVEL = [porPapel(1, 1, 'aprovador')];

describe('Teto de 100 regras por empresa', () => {
  it('duas criações na 100ª vaga → 201 e 422 regras_de_aprovacao_demais; ficam 100', async () => {
    const cena = await cenaDeRegras();
    await encherDeRegras(cena, { quantas: 99, niveis: UM_NIVEL });

    const respostas = await Promise.all([
      postar(cena, { corpo: corpoDaRegra() }),
      postar(cena, { corpo: corpoDaRegra() }),
    ]);

    expect(statusDas(respostas)).toEqual([201, 422]);
    expect(recusaDe(comStatus(respostas, 422))).toMatchObject({
      codigo: 'regras_de_aprovacao_demais',
      detalhes: { limite: 100, total: 100 },
    });
    expect(await listar(cena)).toHaveLength(100);
  });

  it('as inativas contam; o PATCH segue livre e outra empresa não é afetada', async () => {
    const cena = await cenaDeRegras();
    const regra = await criarOk(cena);
    await encherDeRegras(cena, { quantas: 99, niveis: UM_NIVEL, ativo: false });

    const cheia = await recusada(cena, async () => postar(cena, { corpo: corpoDaRegra() }));

    expect(cheia).toMatchObject({ status: 422, codigo: 'regras_de_aprovacao_demais' });
    await alterarOk(cena, regra, { nome: 'Ainda edita' });
    await criarOk(await cenaDeRegras());
  });

  it('lista de 100 regras de 10 níveis numa empresa de 500 vínculos: completa e sem aviso', async () => {
    const cena = await cenaDeRegras();
    // Gente bastante para 10 níveis de 50 aprovações: o pior caso do cálculo dos avisos.
    await encherDeAprovadores(cena, 500);
    const niveis = Array.from({ length: 10 }, (_, i) => porPapel(i + 1, 50, 'aprovador'));
    await encherDeRegras(cena, { quantas: 100, niveis });

    const lista = await listar(cena);

    expect(lista).toHaveLength(100);
    expect(lista.every((regra) => regra.niveis.length === 10 && regra.avisos.length === 0)).toBe(true);
  }, 30_000);
});

describe('30 escritas de regras por minuto, por usuário na empresa', () => {
  it('a 31ª → 429 sem efeito; ler, outro usuário e as escritas de títulos seguem', async () => {
    const { cena, doTitulo } = await cenaDeRegrasComTitulo();
    const outro = await criarMembro(cena.empresa, { papel: 'admin_empresa' });
    const sessaoDoOutro = await entrar(cena.app, outro.email);
    const regra = await criarOk(cena);
    const semMudanca = { id: regra.id, corpo: { versao: 1, nome: regra.nome } };
    for (let i = 0; i < 29; i += 1) expect((await alterar(cena, semMudanca)).status).toBe(200);

    const patch = await recusada(cena, async () => alterar(cena, semMudanca));
    const post = await recusada(cena, async () => postar(cena, { corpo: corpoDaRegra() }));

    expect(patch).toMatchObject({ status: 429, codigo: 'limite_excedido' });
    expect(post).toMatchObject({ status: 429, codigo: 'limite_excedido' });
    expect(await obter(cena, regra.id)).toEqual(regra);
    expect((await alterar(cena, { ...semMudanca, sessao: sessaoDoOutro })).status).toBe(200);
    await editarOk(doTitulo, { descricao: 'Títulos têm o próprio limite' });
  }, 30_000);
});

interface Abertura {
  readonly cena: Cena;
  readonly tituloId: string;
  readonly aprovador: string;
  readonly regra: Regra;
}

/** Título aberto e uma regra de um aprovador, prontos para a solicitação abrir. */
async function antesDeAbrir(): Promise<Abertura> {
  const { cena, tituloId } = await cenaDeRegrasComTitulo();
  const aprovador = await pessoa(cena);
  const regra = await criarOk(cena, { niveis: [dePessoas([aprovador])] });
  return { cena, tituloId, aprovador, regra };
}

/** Abre a solicitação com o retrato da regra como nasceu (um nível, um aprovador). */
async function abrir(a: Abertura, executor: Executor): Promise<void> {
  const { tituloId } = a;
  const regra = { id: a.regra.id, niveis: [porPessoas(1, 1, [a.aprovador])] };
  const nova = { organizacaoId: a.cena.empresa, tituloId, regra, motivo: 'alteracao' };
  await inserirSolicitacao(nova, executor);
  await executor.query(`update titulos set status = 'aguardando_aprovacao' where id = $1`, [tituloId]);
}

async function abertasDo(tituloId: string): Promise<unknown[]> {
  const { rows } = await dono.query<object>(
    `select status, regra_snapshot -> 'niveis' as niveis from solicitacoes_aprovacao where titulo_id = $1`,
    [tituloId],
  );
  return rows;
}

const TROCA = { versao: 1, niveis: [dePapel('admin_empresa'), dePapel('aprovador')] };

describe('PATCH × solicitação que abre pela mesma regra (D62 c)', () => {
  it('abertura ainda sem COMMIT → o PATCH dá 200 sem esperar; a solicitação guarda o retrato antigo', async () => {
    const a = await antesDeAbrir();
    const conexao = await dono.connect();
    try {
      await conexao.query('begin');
      await abrir(a, conexao);

      const resposta = await alterar(a.cena, { id: a.regra.id, corpo: TROCA });
      await conexao.query('commit');

      expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    } finally {
      conexao.release(true);
    }
    const niveis = [porPessoas(1, 1, [a.aprovador])];
    expect(await abertasDo(a.tituloId)).toEqual([{ status: 'pendente', niveis }]);
    expect((await obter(a.cena, a.regra.id)).niveis).toHaveLength(2);
  });

  it('PATCH parado na troca dos níveis → a solicitação abre com a regra de antes e o PATCH dá 200', async () => {
    const a = await antesDeAbrir();
    const pausa = await dono.connect();
    try {
      await pausa.query('begin');
      await pausa.query('select 1 from regra_niveis where regra_id = $1 for update', [a.regra.id]);
      const { rows } = await pausa.query<{ pid: number }>('select pg_backend_pid() as pid');
      const alteracao = alterar(a.cena, { id: a.regra.id, corpo: TROCA });
      await esperarQuemEspera(rows[0]?.pid ?? 0);
      await comoDonoEmTransacao(async (c) => abrir(a, c));
      await pausa.query('commit');

      const resposta = await alteracao;

      expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    } finally {
      pausa.release(true);
    }
    const niveis = [porPessoas(1, 1, [a.aprovador])];
    expect(await abertasDo(a.tituloId)).toEqual([{ status: 'pendente', niveis }]);
    expect((await obter(a.cena, a.regra.id)).niveis).toHaveLength(2);
  });
});

describe('Idempotency-Key (RN-18)', () => {
  it('POST: replay devolve o mesmo 201 sem segunda regra; outro corpo → 409', async () => {
    const cena = await cenaDeRegras();
    const pedido = { corpo: corpoDaRegra(), chave: novaChave('regras') };

    const primeira = await postar(cena, pedido);
    const depois = await gravadoNa(cena.empresa);
    const replay = await postar(cena, pedido);
    const outro = async (): Promise<Response> =>
      postar(cena, { ...pedido, corpo: corpoDaRegra({ nome: 'Outra' }) });

    expect([primeira.status, replay.status]).toEqual([201, 201]);
    expect(replay.body).toEqual(primeira.body);
    expect(await recusada(cena, outro)).toMatchObject({ status: 409, codigo: 'idempotencia_conflito' });
    expect(await gravadoNa(cena.empresa)).toEqual(depois);
  });

  it('PATCH: replay com a versão já velha devolve o mesmo 200, sem nova versão; outro corpo → 409', async () => {
    const cena = await cenaDeRegras();
    const { id } = await criarOk(cena);
    const pedido = { id, corpo: { versao: 1, ativo: false }, chave: novaChave('regras') };

    const primeira = await alterar(cena, pedido);
    const replay = await alterar(cena, pedido);
    const outro = async (): Promise<Response> =>
      alterar(cena, { ...pedido, corpo: { versao: 2, ativo: true } });

    expect([primeira.status, replay.status]).toEqual([200, 200]);
    expect(replay.body).toEqual(primeira.body);
    expect(await recusada(cena, outro)).toMatchObject({ status: 409, codigo: 'idempotencia_conflito' });
    expect(await auditoriasDa(id)).toHaveLength(2);
    expect(await obter(cena, id)).toMatchObject({ versao: 2, ativo: false });
  });
});
