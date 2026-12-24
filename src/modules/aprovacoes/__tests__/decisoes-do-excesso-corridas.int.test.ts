// S6.4d1 (QA) · corridas do pedido de excesso de multa e juros pelas rotas (RN-08, RN-18, D74): duas decisões,
// aprovar × rejeitar e lotes cruzados. Uma passa e a outra é recusada; nunca 500, impasse, duas decisões ou
// título mudado. As pausas são por trava, sem sleep fixo.
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { porPessoas, type RegraDoCenario } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Comando, emOrdem, statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { gravadoDo, recusaDe } from '../../titulos/__tests__/apoio-de-edicao.js';
import type { Titulo } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  aprovar,
  type Decidir,
  decisoesDa,
  type EmDecisao,
  type Mesa,
  mesaNa,
  pendente,
  rejeitar,
} from './apoio-de-decisoes.js';
import {
  deDuasParcelas,
  jaAprovado,
  nuncaAprovado,
  pedirExcesso,
  regraDoExcesso,
  valorNovo,
} from './apoio-de-excesso.js';
import { type Item, lote, recusadosDe, resumoDo } from './apoio-de-lote.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Um app no arquivo todo. Davi pede; Ana e Bia disputam. */
const app = novaApp();
let m: Mesa;
let regra: RegraDoCenario;

beforeAll(async () => {
  m = await mesaNa(app);
  regra = await regraDoExcesso(m, porPessoas(1, 1, [m.ana.usuarioId, m.bia.usuarioId]));
});

async function excessoDe(t: Titulo, parcela = 0): Promise<EmDecisao> {
  return { t, id: await pedirExcesso(m, t, { regra, por: [m.davi], parcela }) };
}

/** Os excessos das duas parcelas de um título. */
async function doMesmoTitulo(): Promise<EmDecisao[]> {
  const t = await deDuasParcelas(m, valorNovo(1000), valorNovo(2000));
  return [await excessoDe(t), await excessoDe(t, 1)];
}

/** Um excesso de cada título e, no meio, a aprovação de um título. */
async function deTitulosDiferentes(): Promise<EmDecisao[]> {
  const primeiro = await excessoDe(await nuncaAprovado(m));
  return [primeiro, await pendente(m, valorNovo(9000)), await excessoDe(await nuncaAprovado(m))];
}

const NOS_TITULOS = (ps: readonly EmDecisao[]): Comando => [
  'select 1 from titulos where id = any($1::uuid[]) order by id for update',
  [ps.map((p) => p.t.id)],
];
const itens = (ps: readonly EmDecisao[]): Item[] => ps.map((p): Item => [p]);
const statusOrdenados = (respostas: readonly Response[]): number[] => respostas.map((r) => r.status).sort();

describe('Duas decisões do mesmo excesso', () => {
  it.each<readonly [string, Decidir, Decidir, string]>([
    ['aprovar × aprovar', aprovar, aprovar, 'aprovada'],
    ['aprovar × rejeitar', aprovar, rejeitar, 'aprovada'],
    ['rejeitar × aprovar', rejeitar, aprovar, 'rejeitada'],
  ])('%s: a primeira grava, a segunda leva 409 e o título não muda', async (...caso) => {
    const [, primeira, segunda, fim] = caso;
    const p = await excessoDe(await jaAprovado(m));
    const antes = await gravadoDo(p.t.id);

    const [venceu, perdeu] = await emOrdem(
      NOS_TITULOS([p]),
      async () => primeira(m, p.id, m.ana),
      async () => segunda(m, p.id, m.bia),
    );

    statusDe(venceu, 200);
    expect(recusaDe(perdeu)).toEqual({ status: 409, codigo: 'estado_alterado', detalhes: { versao: 2 } });
    expect(await resumoDo(p.t.id)).toEqual(['aberto', 'aprovada 1 1', `${fim} 1 1`]);
    expect(await gravadoDo(p.t.id)).toEqual(antes);
  });

  it('seis rodadas soltas de aprovar × rejeitar: sempre um 200, um 409 e uma decisão só', async () => {
    for (let rodada = 0; rodada < 6; rodada += 1) {
      const p = await excessoDe(await nuncaAprovado(m));
      const respostas = await Promise.all([aprovar(m, p.id, m.ana), rejeitar(m, p.id, m.bia)]);
      expect(statusOrdenados(respostas)).toEqual([200, 409]);
      expect(await decisoesDa(p.id)).toHaveLength(1);
    }
  });
});

describe('Lotes cruzados, com os ids em ordem inversa', () => {
  it.each([
    ['dois excessos do mesmo título', doMesmoTitulo],
    ['excessos e aprovação de títulos diferentes', deTitulosDiferentes],
  ])('%s: um grava tudo e o outro é recusado em todos', async (_caso, montar) => {
    const ps = await montar();

    const [daAna, daBia] = await emOrdem(
      NOS_TITULOS(ps),
      async () => lote(m, m.ana, ...itens(ps)),
      async () => lote(m, m.bia, ...itens(ps.toReversed())),
    );

    statusDe(daAna, 200);
    const velhas = ps.toReversed().map(({ id }) => ({ id, codigo: 'estado_alterado', versao: 2 }));
    expect(recusadosDe(daBia)).toEqual(velhas);
    for (const { id } of ps) expect((await decisoesDa(id)).map((d) => d.por)).toEqual([m.ana.usuarioId]);
  });

  it('seis rodadas soltas: sempre um 200 e um 422 com todos; uma decisão em cada', async () => {
    for (const montar of [1, 2, 3].flatMap(() => [doMesmoTitulo, deTitulosDiferentes])) {
      const ps = await montar();
      const respostas = await Promise.all([
        lote(m, m.ana, ...itens(ps)),
        lote(m, m.bia, ...itens(ps.toReversed())),
      ]);
      expect(statusOrdenados(respostas)).toEqual([200, 422]);
      for (const { id } of ps) expect(await decisoesDa(id)).toHaveLength(1);
    }
  });

  it('lote × rejeição de um dos excessos: a rejeição antes derruba o lote e o outro fica pendente', async () => {
    const [a, b] = await doMesmoTitulo();
    if (a === undefined || b === undefined) throw new Error('faltou excesso');

    const [rejeicao, doLote] = await emOrdem(
      NOS_TITULOS([a]),
      async () => rejeitar(m, b.id, m.bia),
      async () => lote(m, m.ana, [a], [b]),
    );

    statusDe(rejeicao, 200);
    expect(recusadosDe(doLote)).toEqual([{ id: b.id, codigo: 'estado_alterado', versao: 2 }]);
    expect(await resumoDo(a.t.id)).toEqual(['aberto', 'pendente 1 0', 'rejeitada 1 1']);
  });
});
