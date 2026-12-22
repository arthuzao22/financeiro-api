import { describe, expect, it } from 'vitest';
import { Dinheiro } from '../../valores/dinheiro.js';
import type { OrdemDeRestritividade } from '../ordem-de-restritividade.js';
import { OrdemPorExigencia } from '../ordem-por-exigencia.js';
import type { RegraDeAprovacao } from '../regra-de-aprovacao.js';
import { SelecaoDeRegra } from '../selecao-de-regra.js';
import type { TituloParaAprovacao } from '../titulo-para-aprovacao.js';
import {
  ADS,
  ALUGUEL,
  centavos,
  linha,
  LOJA,
  LOJA_NORTE,
  MARKETING,
  MATRIZ,
  motor,
  nivelDe,
  nivelDoPapel,
  permutacoes,
  regra,
  TI,
  titulo,
} from './apoio.js';

const R1 = regra({ valorMinimo: centavos(500000) });
const R2 = regra({ valorMinimo: centavos(500000), categoriaIds: [MARKETING] });
const R3 = regra({ categoriaIds: [MARKETING], centroDeCustoIds: [LOJA] });
const R4 = regra({ valorMinimo: centavos(100000), valorMaximo: centavos(500000) });
const LIVRE = regra();
const somar = (...parcelas: number[]): Dinheiro =>
  parcelas.reduce((soma, parcela) => soma.somar(centavos(parcela)), Dinheiro.zero());

describe('regraPara: quando a regra se aplica (RN-09, D60 d)', () => {
  it.each<[string, RegraDeAprovacao, TituloParaAprovacao, boolean]>([
    ['C01: R1, total 499999', R1, titulo(499999), false],
    ['C02: R1, total 500000 (mínimo inclusivo)', R1, titulo(500000), true],
    ['C03: R4, total 500000 (máximo inclusivo)', R4, titulo(500000), true],
    ['C03: R4, total 100000 (mínimo inclusivo)', R4, titulo(100000), true],
    ['C04: R4, total 500001', R4, titulo(500001), false],
    ['C05: R4, total 99999', R4, titulo(99999), false],
    [
      'C06: R1, três parcelas que só juntas chegam ao mínimo',
      R1,
      titulo(0, { valorTotal: somar(166666, 166666, 166668) }),
      true,
    ],
    // C07 a C09 (encargo, desconto e parcela cancelada) ficam na S5.4, onde o total é montado.
    [
      'C10: R2, 900000 com só parte em Marketing: conta o total',
      R2,
      titulo(900000, { rateio: [linha(ALUGUEL), linha(ADS)] }),
      true,
    ],
    ['C11: R2, 900000 sem Marketing', R2, titulo(900000), false],
    ['C12: R2, 499999 em Ads', R2, titulo(499999, { rateio: [linha(ADS)] }), false],
    [
      'C13: R3, pai cobre filha nos dois critérios',
      R3,
      titulo(100, { rateio: [linha(ADS, LOJA_NORTE)] }),
      true,
    ],
    [
      'C14: R3, categoria numa linha e centro em outra',
      R3,
      titulo(10000, { rateio: [linha(ADS, MATRIZ), linha(ALUGUEL, [LOJA])] }),
      false,
    ],
    ['C15: R3, linha sem centro', R3, titulo(10000, { rateio: [linha(ADS)] }), false],
    ['C16: regra sem critério, total 1', LIVRE, titulo(1), true],
    ['C17: R1, receber 900000', R1, titulo(900000, { tipo: 'receber' }), false],
    [
      'C17: regra de receber com título a receber',
      regra({ tipoTitulo: 'receber' }),
      titulo(900000, { tipo: 'receber' }),
      false,
    ],
    ['C17: regra de receber com título a pagar', regra({ tipoTitulo: 'receber' }), titulo(900000), false],
    ['C18: regra inativa', regra({ ativo: false }), titulo(900000), false],
  ])('%s', (...caso) => {
    const [, candidata, alvo, aplica] = caso;
    expect(motor.regraPara(alvo, [candidata])).toBe(aplica ? candidata : null);
  });

  it('regra na filha não cobre a mãe nem a irmã', () => {
    const soAds = regra({ categoriaIds: ['cat-ads'] });
    const alvo = titulo(1, { rateio: [linha([MARKETING]), linha(['cat-eventos', MARKETING])] });
    expect(motor.regraPara(alvo, [soAds])).toBeNull();
  });

  it('ids da mesma lista combinam com OU', () => {
    const duas = regra({ categoriaIds: [TI, MARKETING] });
    expect(motor.regraPara(titulo(1, { rateio: [linha(ADS)] }), [duas])).toBe(duas);
  });

  it('regra só de centro ignora a categoria', () => {
    const daLoja = regra({ centroDeCustoIds: [LOJA] });
    expect(motor.regraPara(titulo(1, { rateio: [linha(ALUGUEL, LOJA_NORTE)] }), [daLoja])).toBe(daLoja);
    expect(motor.regraPara(titulo(1, { rateio: [linha(ALUGUEL, MATRIZ)] }), [daLoja])).toBeNull();
  });

  it('sem regra cadastrada → null', () => {
    expect(motor.regraPara(titulo(900000), [])).toBeNull();
  });
});

/** Regra com um nível de papel por mínimo informado. */
const alcada = (id: string, minimos: readonly number[], prioridade = 1): RegraDeAprovacao =>
  regra({ id, prioridade, niveis: minimos.map((minimo, indice) => nivelDoPapel(indice + 1, minimo)) });

const DISPUTAS: readonly [string, RegraDeAprovacao, RegraDeAprovacao][] = [
  ['C20: mais níveis vence a prioridade', alcada('b', [1, 1], 1), alcada('a', [1], 9)],
  ['C21: 2 níveis [1,1] vencem 1 nível [3]', alcada('b', [1, 1]), alcada('a', [3])],
  ['C22: soma 3 vence soma 2 e a prioridade', alcada('b', [1, 2], 1), alcada('a', [1, 1], 9)],
  ['C23: soma igual, prioridade maior', alcada('b', [1, 2], 5), alcada('a', [2, 1], 1)],
  ['C24: tudo igual, menor id', alcada('a', [1], 5), alcada('b', [1], 5)],
];

describe('regraPara: a mais restritiva (D60 e)', () => {
  it.each(DISPUTAS)('%s', (_caso, vence, perde) => {
    expect(motor.regraPara(titulo(1), [vence, perde])).toBe(vence);
  });

  it.each(DISPUTAS)('C25: lista invertida, %s', (_caso, vence, perde) => {
    expect(motor.regraPara(titulo(1), [perde, vence])).toBe(vence);
  });

  it('C25: todas as ordens de cinco regras dão a mesma vencedora e a lista recebida não muda', () => {
    const vencedora = alcada('e', [1, 2], 5);
    const regras = [
      alcada('a', [9], 9),
      alcada('b', [1, 1], 9),
      alcada('c', [2, 1], 1),
      vencedora,
      alcada('f', [1, 2], 5),
    ];
    for (const lista of permutacoes(regras)) {
      const copia = [...lista];
      expect(motor.regraPara(titulo(1), lista)).toBe(vencedora);
      expect(lista).toEqual(copia);
    }
  });

  it('C26: Marketing com 2 níveis e TI com 1: vale só a de Marketing, sem somar níveis', () => {
    const marketing = regra({
      id: 'a',
      categoriaIds: [MARKETING],
      niveis: [nivelDe(1, ['ana']), nivelDe(2, ['bia'])],
    });
    const ti = regra({ id: 'b', categoriaIds: [TI], niveis: [nivelDe(1, ['davi'])] });
    const escolhida = motor.regraPara(titulo(1, { rateio: [linha(ADS), linha([TI])] }), [ti, marketing]);
    expect(escolhida).toBe(marketing);
    expect(escolhida?.niveis.flatMap((nivel) => nivel.usuarioIds)).toEqual(['ana', 'bia']);
  });

  it('a mais restritiva que não se aplica (ou está inativa) não disputa', () => {
    const simples = alcada('a', [1]);
    const inativa = { ...alcada('b', [1, 1, 1]), ativo: false };
    const foraDaFaixa = { ...alcada('c', [1, 1]), valorMinimo: centavos(2) };
    expect(motor.regraPara(titulo(1), [inativa, foraDaFaixa, simples])).toBe(simples);
  });

  it('OrdemPorExigencia: antissimétrica e zero só para a mesma regra', () => {
    const ordem = new OrdemPorExigencia();
    for (const [, vence, perde] of DISPUTAS) {
      expect(ordem.comparar(vence, perde)).toBeLessThan(0);
      expect(ordem.comparar(perde, vence)).toBeGreaterThan(0);
      expect(ordem.comparar(vence, vence)).toBe(0);
    }
  });

  it('SelecaoDeRegra: critérios e ordem são trocáveis (injeção)', () => {
    const menosNiveis: OrdemDeRestritividade = { comparar: (a, b) => a.niveis.length - b.niveis.length };
    const selecao = new SelecaoDeRegra([], menosNiveis);
    const curta = alcada('z', [1]);
    expect(selecao.escolher(titulo(1), [alcada('a', [1, 1]), curta])).toBe(curta);
  });
});
