// S7.7c (QA) · o aceite em lote contra quem mexe na mesma conta: outro lote, conciliar, criar pela linha,
// estornar, desfazer a importação e inativar a conta. Soltos, um vence e o outro não deixa nada; em fila, a
// recusa é a exata. Nenhuma corrida pode dar 5xx (impasse), pôr um item em duas conciliações ou gravar
// metade do lote. Centavos.
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { ParSugerido } from '../../../domain/conciliacao/pares-da-sugestao.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { incoerenciasNa, pedirEstorno } from '../../baixas/__tests__/apoio-do-estorno.js';
import { comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  auditoriasDaConciliacao,
  conciliar,
  desfazerImportacao,
  linhas,
  resumo,
  retratoDa,
} from './apoio-da-conciliacao.js';
import { criadaDe, criarPelaLinha } from './apoio-da-criacao.js';
import { type Cena, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';
import { aceitar, aceitasDe, paresDiretos } from './apoio-do-aceite.js';

const RODADAS = 8;
const app = novaApp();
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

type Acao = () => Promise<Response>;
type Trio = readonly [ParSugerido, ParSugerido, ParSugerido];

/** Valores que nenhuma outra rodada usa: o que sobrou de uma não empata com a seguinte. */
async function trio(rodada = 0): Promise<Trio> {
  const base = -1_000n * BigInt(rodada + 1);
  const [um, dois, tres] = await paresDiretos(cena, base - 1n, base - 2n, base - 3n);
  if (um === undefined || dois === undefined || tres === undefined) throw new Error('faltou par');
  return [um, dois, tres];
}

/** Ao mesmo tempo, cada rodada começando por uma; as respostas, na ordem dada. */
async function soltas(rodada: number, [a, b]: readonly [Acao, Acao]): Promise<[Response, Response]> {
  if (rodada % 2 === 0) return Promise.all([a(), b()]);
  const [segunda, primeira] = await Promise.all([b(), a()]);
  return [primeira, segunda];
}

const chaveDo = ({ linhaId, movimentacaoId }: ParSugerido): string => `${linhaId} ${movimentacaoId}`;

/** `linha movimentação` de cada conciliação ativa: item em duas, ou conciliação pela metade, não bate. */
async function gravados(): Promise<string[]> {
  const { rows } = await dono.query<{ par: string }>(
    `select concat_ws(' ', string_agg(i.extrato_linha_id::text, ','),
                             string_agg(i.movimentacao_id::text, ','))
              as par
       from conciliacoes c left join conciliacao_itens i on i.conciliacao_id = c.id and i.ativo
      where c.organizacao_id = $1 and c.status = 'ativa' group by c.id`,
    [cena.empresa],
  );
  return rows.map(({ par }) => par).sort();
}

/** Só isto está conciliado, com uma auditoria para cada, e o livro fecha. */
async function confere(esperados: readonly ParSugerido[]): Promise<void> {
  expect(await gravados()).toEqual(esperados.map(chaveDo).sort());
  expect(await auditoriasDaConciliacao(cena.empresa)).toHaveLength(esperados.length);
  expect(await incoerenciasNa(cena.empresa)).toEqual([]);
}

const LOTE_RECUSADO = ['409 linha_ja_conciliada', '422 sugestao_mudou'];

describe('lote × lote', () => {
  it.each<[string, (pares: Trio) => readonly [ParSugerido[], ParSugerido[]]]>([
    [
      'um par em comum',
      ([a, b, c]) => [
        [a, b],
        [b, c],
      ],
    ],
    [
      'os mesmos pares em ordens opostas',
      ([a, b, c]) => [
        [a, b, c],
        [c, b, a],
      ],
    ],
  ])('%s, soltos: só um grava', async (_caso, dividir) => {
    const feitos: ParSugerido[] = [];
    for (let rodada = 0; rodada < RODADAS; rodada += 1) {
      const [um, outro] = dividir(await trio(rodada));
      const respostas = await soltas(rodada, [
        async () => aceitar(cena, um),
        async () => aceitar(cena, outro),
      ]);
      const [primeira, segunda] = respostas.map(resumo);
      expect([primeira, segunda]).toContain('201');
      expect(LOTE_RECUSADO).toContain(primeira === '201' ? segunda : primeira);
      feitos.push(...(primeira === '201' ? um : outro));
      await confere(feitos);
    }
  });
});

interface Rival {
  readonly nome: string;
  readonly agir: (par: ParSugerido) => Promise<Response>;
  /** O que recebe quando o lote grava antes. */
  readonly perde: string;
  /** O que o lote recebe quando ele termina durante a espera pela conta. */
  readonly lote: string;
  /** O que ele deixa conciliado. */
  readonly deixa: (resposta: Response, par: ParSugerido) => ParSugerido[];
}

const RIVAIS: readonly Rival[] = [
  {
    nome: 'conciliar',
    agir: async ({ linhaId, movimentacaoId }) =>
      conciliar(cena, { linhas: [linhaId], movs: [movimentacaoId] }),
    perde: '409 linha_ja_conciliada',
    lote: '409 linha_ja_conciliada',
    deixa: (_resposta, par) => [par],
  },
  {
    nome: 'criar pela linha',
    agir: async ({ linhaId }) => criarPelaLinha(cena, linhaId),
    perde: '409 linha_ja_conciliada',
    lote: '409 linha_ja_conciliada',
    deixa: (resposta, { linhaId }) => [{ linhaId, movimentacaoId: criadaDe(resposta).movimentacao.id }],
  },
  {
    nome: 'estornar',
    agir: async ({ movimentacaoId: id }) => pedirEstorno(cena, { id }),
    perde: '422 movimentacao_conciliada',
    lote: '422 sugestao_mudou',
    deixa: () => [],
  },
  {
    nome: 'desfazer a importação',
    agir: async ({ linhaId }) => desfazerImportacao(cena, linhaId),
    perde: '422 importacao_com_conciliacao',
    lote: '422 extrato_linha_anulada',
    deixa: () => [],
  },
];

describe.each(RIVAIS)('lote × $nome', ({ agir, perde, lote, deixa }) => {
  it('soltos: um vence, e o outro não deixa nada', async () => {
    const feitos: ParSugerido[] = [];
    for (let rodada = 0; rodada < RODADAS; rodada += 1) {
      const pares = await trio(rodada);
      const [aceitou, rival] = await soltas(rodada, [
        async () => aceitar(cena, pares),
        async () => agir(pares[1]),
      ]);
      if (aceitou.status === 201) {
        expect(resumo(rival)).toBe(perde);
        feitos.push(...pares);
      } else {
        expect(rival.status).toBeLessThan(300);
        expect([lote, '422 sugestao_mudou']).toContain(resumo(aceitou));
        feitos.push(...deixa(rival, pares[1]));
      }
      await confere(feitos);
    }
  });

  it('em fila, o lote antes: o outro é recusado', async () => {
    const pares = await trio();
    const respostas = await emOrdem(
      travaDaConta(cena.contaId),
      async () => aceitar(cena, pares),
      async () => agir(pares[1]),
    );
    expect(respostas.map(resumo)).toEqual(['201', perde]);
    await confere(pares);
  });

  it('em fila, o outro antes: o lote relê e não grava nenhum dos três', async () => {
    const pares = await trio();
    const [rival, aceitou] = await emOrdem(
      travaDaConta(cena.contaId),
      async () => agir(pares[1]),
      async () => aceitar(cena, pares),
    );
    expect(rival.status, JSON.stringify(rival.body)).toBeLessThan(300);
    expect(resumo(aceitou)).toBe(lote);
    await confere(deixa(rival, pares[1]));
  });
});

it('duas movimentações foram para outra linha na espera: 409 com as duas, na ordem do corpo', async () => {
  const [a, b, c] = await trio();
  const [outra = ''] = await linhas(cena, -2_005n);
  const movs = [c.movimentacaoId, b.movimentacaoId];
  const [conciliou, aceitou] = await emOrdem(
    travaDaConta(cena.contaId),
    async () => conciliar(cena, { linhas: [outra], movs: [...movs].reverse() }),
    async () => aceitar(cena, [c, a, b]),
  );
  expect([conciliou, aceitou].map(resumo)).toEqual(['201', '409 movimentacao_ja_conciliada']);
  expect(erroDe(aceitou).detalhes).toEqual({ movimentacaoIds: movs });
  expect(await auditoriasDaConciliacao(cena.empresa)).toHaveLength(1);
});

describe('lote × inativar a conta', () => {
  const inativar = `update contas_financeiras set ativo = false where id = $1`;

  it('solto: grava todos ou recebe 422 conta_inativa', async () => {
    const feitos: ParSugerido[] = [];
    for (let rodada = 0; rodada < RODADAS; rodada += 1) {
      const pares = await trio(rodada);
      const inativando = async (): Promise<unknown> => dono.query(inativar, [cena.contaId]);
      const antes = rodada % 2 === 0 ? inativando() : null;
      const [aceitou] = await Promise.all([aceitar(cena, pares), antes ?? inativando()]);
      expect(['201', '422 conta_inativa']).toContain(resumo(aceitou));
      if (aceitou.status === 201) feitos.push(...pares);
      await confere(feitos);
      await dono.query('update contas_financeiras set ativo = true where id = $1', [cena.contaId]);
    }
  });

  it('D102: inativada durante a espera: 422 conta_inativa, sem gravar', async () => {
    const pares = await trio();
    const { conciliacao } = await retratoDa(cena);
    const aceitou = await comPausa([[inativar, [cena.contaId]]], async ({ pid, soltar }) => {
      const pedido = aceitar(cena, pares);
      await quemEspera(pid);
      await soltar();
      return pedido;
    });
    expect(resumo(aceitou)).toBe('422 conta_inativa');
    expect(erroDe(aceitou).detalhes).toEqual({ contaId: cena.contaId });
    expect((await retratoDa(cena)).conciliacao).toEqual(conciliacao);
    await confere([]);
  });
});

it('RN-18: a mesma chave cinco vezes ao mesmo tempo grava o lote uma vez', async () => {
  const feitos: ParSugerido[] = [];
  for (let rodada = 0; rodada < 4; rodada += 1) {
    const pares = await trio(rodada);
    const chave = novaChave('aceite');
    const pedir: Acao = async () => aceitar(cena, pares, { chave });
    const respostas = await Promise.all(Array.from({ length: 5 }, pedir));
    const [criada, ...repetidas] = respostas.filter(({ status }) => status === 201).map(aceitasDe);
    for (const repetida of repetidas) expect(repetida).toEqual(criada);
    const outras = respostas.map(resumo).filter((resposta) => resposta !== '201');
    expect(outras.filter((resposta) => resposta !== '409 requisicao_em_andamento')).toEqual([]);
    expect(aceitasDe(await pedir())).toEqual(criada);
    feitos.push(...pares);
    await confere(feitos);
  }
});
