// S7.9c (QA) · cenário 25 do parecer: empresas sorteadas com semente fixa. A situação de cada movimentação bate com a
// referência, o filtro com o campo, os contadores com as listas, e consultar não muda nada.
import { afterAll, expect, it } from 'vitest';
import { SITUACOES_NA_CONCILIACAO } from '../../../domain/conciliacao/situacao-da-movimentacao.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { incoerenciasNa } from '../../baixas/__tests__/apoio-do-estorno.js';
import { type Linha, linhasDe } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import { retratoDa } from './apoio-da-conciliacao.js';
import { idsDoExtrato } from './apoio-da-listagem.js';
import { pendentesDe, pendentesNoLivroDe } from './apoio-dos-pendentes.js';
import type { Cena } from './apoio-das-sugestoes.js';
import {
  type ContaNaReferencia,
  type Foto,
  fotoDa,
  julgar,
  pendentesNaFoto,
} from './referencia-dos-pendentes.js';
import { viver } from './sorteio-dos-pendentes.js';

const app = novaApp();
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const TODAS = { limite: 200 };
const idsDas = (linhas: readonly Linha[]): string[] => linhas.map(({ id }) => id);
const somar = (contas: readonly ContaNaReferencia[], campo: 'linhas' | 'movs' | 'nascidas'): number =>
  contas.reduce((total, conta) => total + conta[campo], 0);

/** Devolve o livro como a rota o mostra. */
async function conferirCampo(cena: Cena, foto: Foto): Promise<readonly Linha[]> {
  const livro = await linhasDe(cena, TODAS);
  const mostradas = Object.fromEntries(livro.map((linha) => [linha.id, linha.situacaoConciliacao]));
  expect(mostradas).toEqual(Object.fromEntries(foto.movs.map((mov) => [mov.id, julgar(foto, mov).situacao])));
  expect(livro).toHaveLength(foto.movs.length);
  return livro;
}

/** As quatro situações, sem interseção, somam a lista, na empresa e em cada conta. */
async function conferirFiltro(cena: Cena, livro: readonly Linha[], contaId?: string): Promise<void> {
  const daConta = livro.filter(({ conta }) => contaId === undefined || conta.id === contaId);
  const juntas: string[] = [];
  for (const situacaoConciliacao of SITUACOES_NA_CONCILIACAO) {
    const filtradas = await linhasDe(cena, { ...TODAS, contaId, situacaoConciliacao });
    const esperadas = daConta.filter((linha) => linha.situacaoConciliacao === situacaoConciliacao);
    expect(filtradas, situacaoConciliacao).toEqual(esperadas);
    juntas.push(...idsDas(filtradas));
  }
  expect(juntas.sort()).toEqual(idsDas(daConta).sort());
}

async function conferirContadores(cena: Cena, contas: readonly ContaNaReferencia[]): Promise<void> {
  const [ativas, inativas] = [contas.filter(({ ativa }) => ativa), contas.filter(({ ativa }) => !ativa)];
  expect(await pendentesDe(cena)).toEqual({
    linhasPendentes: somar(ativas, 'linhas'),
    emContasInativas: { linhasPendentes: somar(inativas, 'linhas') },
    contas: contas.map(({ id, ativa, periodo, linhas }) => ({
      contaId: id,
      ativa,
      periodo,
      linhasPendentes: linhas,
    })),
  });
  expect(await pendentesNoLivroDe(cena)).toEqual({
    movimentacoesPendentes: somar(ativas, 'movs'),
    nascidasDoExtrato: somar(ativas, 'nascidas'),
    emContasInativas: { movimentacoesPendentes: somar(inativas, 'movs') },
    contas: contas.map(({ id, ativa, movs, nascidas }) => ({
      contaId: id,
      ativa,
      movimentacoesPendentes: movs,
      nascidasDoExtrato: nascidas,
    })),
  });
}

/** Os números da conta são o tamanho das listas dela. */
async function conferirListas(cena: Cena, conta: ContaNaReferencia): Promise<void> {
  const filtro = { ...TODAS, contaId: conta.id, situacaoConciliacao: 'pendente' };
  expect(await linhasDe(cena, filtro)).toHaveLength(conta.movs);
  expect(await linhasDe(cena, { ...filtro, origem: 'conciliacao' })).toHaveLength(conta.nascidas);
  const naConta = { ...cena, contaId: conta.id };
  expect(await idsDoExtrato(naConta, { situacao: 'pendente' })).toHaveLength(conta.linhas);
}

it.each([25, 791, 1_005, 2_026, 77_007, 400_409])(
  'cenário 25: as rotas e a referência concordam, semente %i',
  async (semente) => {
    const cena = await viver(app, semente);
    const foto = await fotoDa(cena.empresa);
    const contas = pendentesNaFoto(foto);
    const antes = await retratoDa(cena);

    const livro = await conferirCampo(cena, foto);
    await conferirFiltro(cena, livro);
    await conferirContadores(cena, contas);
    for (const conta of contas) {
      await conferirFiltro(cena, livro, conta.id);
      await conferirListas(cena, conta);
    }
    expect(await retratoDa(cena), 'consultar não grava nada, nem auditoria').toEqual(antes);
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);

    // O sorteio passou por tudo que o teste diz provar.
    const regras = new Set(foto.movs.map((mov) => julgar(foto, mov).regra));
    expect([...regras].sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(foto.linhas.some(({ anulada }) => anulada)).toBe(true);
    const inativas = contas.filter(({ ativa }) => !ativa);
    expect(somar(inativas, 'linhas') + somar(inativas, 'movs')).toBeGreaterThan(0);
  },
  60_000,
);
