// S6.4d3 (QA) · quem fica sabendo do pedido de excesso de multa e juros (RN-08, RN-12; D61 g, D66, D74, D76), da
// rota ao painel, pelo worker de verdade. Cada conferência lê todos os avisos do pedido no banco inteiro.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { porPessoas } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import { banco, encerrarTudo, novaApp, vincular } from '../../auth/__tests__/cenario-de-auth.js';
import { criarMembro, type OpcoesDoMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { ListaResposta, listar } from '../../notificacoes/__tests__/cenario-de-notificacoes.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import type { Titulo } from '../../titulos/__tests__/cenario-de-titulos.js';
import { destinoDe, eventosPara } from './apoio-de-avisos.js';
import {
  avisosDo,
  conferirTextos,
  pedirEPublicar,
  publicar,
  quemSoube,
  reentregar,
} from './apoio-de-avisos-do-excesso.js';
import {
  aprovar,
  aprovarNa,
  mudarVencimento,
  ok,
  type Pessoa,
  rejeitar,
  tituloAgora,
} from './apoio-de-decisoes.js';
import { cancelarTitulo } from './apoio-de-encerramento.js';
import {
  deDuasParcelas,
  jaAprovado,
  nuncaAprovado,
  type PedidoDeExcesso,
  regraDoExcesso,
  valorNovo,
} from './apoio-de-excesso.js';
import { bancada, mudarEquipe } from './apoio-de-lembretes.js';
import { type Elenco, elenco, esvaziarOutbox, type Nome } from './apoio-do-elenco.js';

/** O job diário passa por todas as empresas do banco de teste. */
vi.setConfig({ testTimeout: 60_000 });

/** Um app no arquivo todo. Caio cria os títulos; `e` é a empresa dos testes, e `outra`, a do isolamento. */
const app = novaApp();
let e: Elenco;
let outra: Elenco;

beforeAll(async () => {
  e = await elenco([[['ana', 'bia', 'davi']]], { app });
  outra = await elenco([[['ana']]], { app });
});
beforeEach(esvaziarOutbox);
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

type Nivel = readonly [quem: readonly Nome[], minimo?: number];

/** O pedido destas pessoas, nesta ordem, com os níveis dados. */
async function pedido(niveis: readonly Nivel[], por: readonly Nome[], parcela = 0): Promise<PedidoDeExcesso> {
  const doRetrato = niveis.map(([quem, minimo = 1], i) =>
    porPessoas(
      i + 1,
      minimo,
      quem.map((nome) => e[nome].usuarioId),
    ),
  );
  return { regra: await regraDoExcesso(e.m, ...doRetrato), por: por.map((nome) => e[nome]), parcela };
}

const TODOS: Nivel = [['caio', 'ana', 'bia', 'davi']];

const APROVADO = {
  tipo: 'excesso_aprovado',
  titulo: 'Pedido de excesso de multa e juros aprovado: parcela 1 do título "Compra de insumos"',
};
const REJEITADO = {
  tipo: 'excesso_rejeitado',
  titulo: 'Pedido de excesso de multa e juros rejeitado: parcela 1 do título "Compra de insumos"',
};

describe('Desfecho: só quem fez o último pedido (D76 a)', () => {
  it.each([
    { nome: 'aprovado', por: ['bia', 'davi'], ultimo: 'davi', criar: nuncaAprovado, decidir: aprovar },
    { nome: 'rejeitado', por: ['davi', 'bia'], ultimo: 'bia', criar: jaAprovado, decidir: rejeitar },
    { nome: 'aprovado', por: ['bia', 'davi', 'bia'], ultimo: 'bia', criar: jaAprovado, decidir: aprovar },
    { nome: 'rejeitado', por: ['bia', 'caio'], ultimo: 'caio', criar: nuncaAprovado, decidir: rejeitar },
  ] as const)('$nome, pedido por $por → $ultimo, uma vez', async ({ nome, por, ultimo, criar, decidir }) => {
    const t = await criar(e.m);
    const id = await pedirEPublicar(e, t, await pedido([TODOS], por));
    await publicar();
    const antes = await avisosDo(id);

    await ok(decidir(e.m, id, e.ana));
    await publicar();
    await Promise.all([1, 2, 3].map(async () => reentregar(e, id)));

    const novos = (await avisosDo(id)).slice(antes.length);
    const esperado = nome === 'aprovado' ? APROVADO : REJEITADO;
    expect(novos).toMatchObject([{ ...esperado, usuarioId: e[ultimo].usuarioId, organizacaoId: e.empresa }]);
    conferirTextos([...antes, ...novos], 1);
    expect(Object.keys(novos[0]?.dados ?? {}).sort()).toEqual(['deduplicacao', 'solicitacaoId', 'tituloId']);
    const painel = ListaResposta.parse(statusDe(await listar(app, e[ultimo].sessao), 200).body);
    expect(painel.dados[0]).toMatchObject({ ...esperado, dados: { tituloId: t.id, solicitacaoId: id } });
  });

  const SEM_AVISO: readonly (readonly [
    string,
    OpcoesDoMembro,
    (quem: { usuarioId: string }) => Promise<void>,
  ])[] = [
    ['com o vínculo suspenso', {}, async (quem) => mudarEquipe(e, quem, 'suspender')],
    [
      'com a conta desativada',
      {},
      async ({ usuarioId }) => {
        await banco.comSistema(async (tx) =>
          tx.usuario.updateMany({ where: { id: usuarioId }, data: { ativo: false } }),
        );
      },
    ],
    ['sem titulos.ver', { negadas: ['titulos.ver'] }, async () => Promise.resolve()],
  ];

  it.each(SEM_AVISO)('último solicitante %s → ninguém, e a entrega não falha', async (...caso) => {
    const [, opcoes, mudar] = caso;
    const quem = await criarMembro(e.empresa, { papel: 'aprovador', ...opcoes });
    const base = await pedido([[['ana']]], ['bia']);
    const id = await pedirEPublicar(e, await nuncaAprovado(e.m), { ...base, por: [e.bia, quem] });
    await mudar(quem);
    await ok(aprovar(e.m, id, e.ana));
    await publicar();
    expect(await avisosDo(id)).toEqual([]);
  });
});

/** Edição de Eva que não cai em regra: ela vira editora, e o título segue aberto. */
async function editadoPorEva(): Promise<Titulo> {
  const t = await nuncaAprovado(e.m);
  statusDe(await mudarVencimento(e.m, { t, por: e.eva }), 200);
  const depois = await tituloAgora(e.m, t.id);
  expect(depois.status).toBe('aberto');
  return depois;
}

describe('Pendente: só quem pode decidir o nível (RN-08, D74 d)', () => {
  it('abertura e avanço: nem criador, nem editora, nem quem pediu; o avanço não avisa quem pediu', async () => {
    const niveis: Nivel[] = [
      [['caio', 'ana', 'bia', 'davi', 'eva']],
      [['caio', 'bia', 'davi', 'eva', 'fabio']],
    ];
    const id = await pedirEPublicar(e, await editadoPorEva(), await pedido(niveis, ['davi', 'bia']));
    await publicar();
    expect(await quemSoube(e, id)).toEqual(['aprovacao_pendente.n1 ana']);

    await ok(aprovar(e.m, id, e.ana));
    await publicar();
    const noNivel2 = ['aprovacao_pendente.n1 ana', 'aprovacao_pendente.n2 fabio'];
    expect(await quemSoube(e, id)).toEqual(noNivel2);

    await ok(aprovarNa(e.m, 2, { id, por: e.fabio }));
    await publicar();
    await reentregar(e, id);
    expect(await quemSoube(e, id)).toEqual([...noNivel2, 'excesso_aprovado bia']);
    const avisos = await avisosDo(id);
    conferirTextos(avisos, 1);
    expect(avisos[0]?.titulo).toBe(
      'Pedido de excesso de multa e juros da parcela 1 do título "Compra de insumos" aguarda a sua aprovação',
    );
  });

  it('1 de 2 aprovações: ninguém é avisado de novo', async () => {
    const id = await pedirEPublicar(
      e,
      await nuncaAprovado(e.m),
      await pedido([[['ana', 'davi'], 2]], ['bia']),
    );
    await publicar();
    const antes = ['aprovacao_pendente.n1 ana', 'aprovacao_pendente.n1 davi'];
    await ok(aprovar(e.m, id, e.ana));
    await publicar();
    expect(await quemSoube(e, id)).toEqual(antes);
  });
});

describe('Cada pedido tem os seus avisos', () => {
  it('duas parcelas do mesmo título, uma aprovada e a outra rejeitada', async () => {
    const t = await deDuasParcelas(e.m, valorNovo(1000), valorNovo(2000));
    const primeiro = await pedirEPublicar(e, t, await pedido([TODOS], ['bia']));
    const segundo = await pedirEPublicar(e, t, await pedido([TODOS], ['davi'], 1));
    await publicar();
    await ok(aprovar(e.m, primeiro, e.ana));
    await ok(rejeitar(e.m, segundo, e.ana));
    await publicar();
    await Promise.all([primeiro, segundo, primeiro, segundo].map(async (id) => reentregar(e, id)));

    expect(await quemSoube(e, primeiro)).toEqual([
      'aprovacao_pendente.n1 ana',
      'aprovacao_pendente.n1 davi',
      'excesso_aprovado bia',
    ]);
    expect(await quemSoube(e, segundo)).toEqual([
      'aprovacao_pendente.n1 ana',
      'aprovacao_pendente.n1 bia',
      'excesso_rejeitado davi',
    ]);
    conferirTextos(await avisosDo(primeiro), 1);
    conferirTextos(await avisosDo(segundo), 2);
  });

  it('dois sucessivos na mesma parcela: o rejeitado avisa Bia, e o novo, aprovado, avisa Davi', async () => {
    const t = await nuncaAprovado(e.m);
    const primeiro = await pedirEPublicar(e, t, await pedido([TODOS], ['bia']));
    await ok(rejeitar(e.m, primeiro, e.ana));
    const segundo = await pedirEPublicar(e, t, await pedido([TODOS], ['davi']));
    await ok(aprovar(e.m, segundo, e.ana));
    await publicar();
    expect(await quemSoube(e, primeiro)).toEqual(['excesso_rejeitado bia']);
    expect(await quemSoube(e, segundo)).toEqual(['excesso_aprovado davi']);
  });
});

describe('Encerrado com o título: nenhum desfecho (D76 c)', () => {
  const FORMAS = [
    ['edição', async (t: Titulo) => mudarVencimento(e.m, { t, por: e.eva })],
    [
      'cancelamento',
      async (t: Titulo) => cancelarTitulo({ ...e.m, ref: { ...e.m.ref, sessao: e.eva.sessao } }, t),
    ],
  ] as const;

  it.each(FORMAS)(
    '%s: quem pediu não sabe; a abertura atrasada também não avisa',
    async (_nome, encerrar) => {
      const [avisado, atrasado] = [await nuncaAprovado(e.m), await nuncaAprovado(e.m)];
      const noPrazo = await pedirEPublicar(e, avisado, await pedido([[['ana']]], ['bia', 'davi']));
      await publicar();
      const tarde = await pedirEPublicar(e, atrasado, await pedido([[['ana']]], ['bia', 'davi']));
      statusDe(await encerrar(avisado), 200);
      statusDe(await encerrar(atrasado), 200);
      await publicar();
      expect(await quemSoube(e, noPrazo)).toEqual(['aprovacao_pendente.n1 ana']);
      expect(await quemSoube(e, tarde)).toEqual([]);
    },
  );
});

const rodarJob = async (): Promise<unknown> => bancada().job.executar();

describe('Os solicitantes esgotam o nível: os administradores (D61 g)', () => {
  const SEM = ['aprovacao_sem_aprovador.n1 eva', 'aprovacao_sem_aprovador.n1 fabio'];

  it.each([
    { nome: 'evento, depois job', por: ['bia', 'davi'], avisar: [publicar, rodarJob] },
    { nome: 'job, depois evento', por: ['eva'], avisar: [rodarJob, publicar] },
  ] as const)('$nome, com $por no nível → uma vez cada', async ({ por, avisar }) => {
    const id = await pedirEPublicar(e, await nuncaAprovado(e.m), await pedido([[por]], por));
    for (const passo of avisar) {
      await passo();
      expect(await quemSoube(e, id)).toEqual(SEM);
    }
    await Promise.all([rodarJob(), reentregar(e, id)]);
    expect(await quemSoube(e, id)).toEqual(SEM);
    const avisos = await avisosDo(id);
    conferirTextos(avisos, 1);
    expect(avisos[0]?.corpo).toBe(
      'O pedido está parado no nível 1: não há pessoas suficientes que possam aprovar. ' +
        'Ajuste a equipe, ou corrija a regra e peça de novo; ' +
        'a parcela segue aceitando pagamento dentro do limite.',
    );
  });

  it('sobra uma e faltam duas: Ana é avisada, e os administradores também', async () => {
    const id = await pedirEPublicar(
      e,
      await nuncaAprovado(e.m),
      await pedido([[['ana', 'bia', 'davi'], 2]], ['bia', 'davi']),
    );
    await publicar();
    await rodarJob();
    expect(await quemSoube(e, id)).toEqual(['aprovacao_pendente.n1 ana', ...SEM]);
  });

  it('sobra quem aprove: o job não avisa ninguém', async () => {
    const id = await pedirEPublicar(e, await nuncaAprovado(e.m), await pedido([TODOS], ['bia', 'davi']));
    await rodarJob();
    expect(await quemSoube(e, id)).toEqual([]);
  });
});

describe('Empresas', () => {
  it('Eva e Davi também administram a outra: só a empresa do pedido aparece no aviso', async () => {
    const { davi, eva }: Readonly<Record<'davi' | 'eva', Pessoa>> = e;
    for (const pessoa of [davi, eva]) {
      await vincular(outra.empresa, pessoa.usuarioId, { papel: 'admin_empresa' });
    }
    const id = await pedirEPublicar(
      e,
      await nuncaAprovado(e.m),
      await pedido([TODOS, [['davi']]], ['bia', 'davi']),
    );
    await publicar();
    const doNivel2 = ['aprovacao_sem_aprovador.n2 eva', 'aprovacao_sem_aprovador.n2 fabio'];
    expect(await quemSoube(e, id)).toEqual(['aprovacao_pendente.n1 ana', ...doNivel2]);
    await ok(rejeitar(e.m, id, e.ana));
    await publicar();
    expect(await quemSoube(e, id)).toEqual([
      'aprovacao_pendente.n1 ana',
      ...doNivel2,
      'excesso_rejeitado davi',
    ]);
    expect(new Set((await avisosDo(id)).map(({ organizacaoId }) => organizacaoId))).toEqual(
      new Set([e.empresa]),
    );
  });

  it('último solicitante suspenso aqui e ativo na outra → não recebe', async () => {
    const quem = await criarMembro(e.empresa, { papel: 'aprovador' });
    await vincular(outra.empresa, quem.usuarioId, { papel: 'admin_empresa' });
    const base = await pedido([[['ana']]], []);
    const id = await pedirEPublicar(e, await nuncaAprovado(e.m), { ...base, por: [quem] });
    await mudarEquipe(e, quem, 'suspender');
    await ok(rejeitar(e.m, id, e.ana));
    await publicar();
    expect(await avisosDo(id)).toEqual([]);
  });

  it('evento da outra empresa com este pedido: erro permanente, e ninguém é avisado', async () => {
    const id = await pedirEPublicar(e, await nuncaAprovado(e.m), await pedido([TODOS], ['bia']));
    await ok(aprovar(e.m, id, e.ana));
    const eventos = await eventosPara(e.empresa, ['aprovacao.aberta', 'aprovacao.status_alterado']);
    const doPedido = eventos.filter(({ agregadoId }) => agregadoId === id);
    expect(doPedido).toHaveLength(2);
    for (const evento of doPedido) {
      const trocado = { ...evento, organizacaoId: outra.empresa };
      await expect(destinoDe(evento.tipo).entregar(trocado)).rejects.toThrow(ErroPermanenteDoEvento);
    }
    expect(await avisosDo(id)).toEqual([]);
  });
});
