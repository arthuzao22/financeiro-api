import { describe, expect, it } from 'vitest';
import { CRITERIO_DE_VALOR, CRITERIOS_SEM_VALOR } from '../criterios-da-regra.js';
import { FaixasDeAprovacao } from '../faixas-de-aprovacao.js';
import type { RegraDeAprovacao } from '../regra-de-aprovacao.js';
import type { TituloParaAprovacao } from '../titulo-para-aprovacao.js';
import { ADS, centavos, linha, LOJA, LOJA_NORTE, MARKETING, regra, titulo } from './apoio.js';

const faixas = new FaixasDeAprovacao(CRITERIOS_SEM_VALOR, CRITERIO_DE_VALOR);
const R1 = regra({ valorMinimo: centavos(500000) });
const R2 = regra({ valorMinimo: centavos(1000000) });
const COM_TETO = regra({ valorMinimo: centavos(500000), valorMaximo: centavos(1000000) });
const DE_MARKETING = regra({ valorMinimo: centavos(500000), categoriaIds: [MARKETING] });
const DA_LOJA = regra({ valorMinimo: centavos(500000), centroDeCustoIds: [LOJA] });

describe('FaixasDeAprovacao (D75)', () => {
  it.each<[string, TituloParaAprovacao, RegraDeAprovacao[], bigint | null, boolean]>([
    ['sem regra', titulo(10000), [], null, false],
    ['abaixo da faixa', titulo(499999), [R1], 500000n, false],
    ['no mínimo (inclusivo)', titulo(500000), [R1], null, true],
    ['o menor mínimo acima, em qualquer ordem', titulo(10000), [R2, R1], 500000n, false],
    ['na primeira faixa, com outra acima', titulo(999000), [R1, R2], 1000000n, true],
    ['regra sem mínimo já vale', titulo(1), [regra()], null, true],
    ['regra sem mínimo e outra acima', titulo(1), [regra(), R1], 500000n, true],
    ['acima do máximo da única regra', titulo(1000001), [COM_TETO], null, false],
    ['regra inativa', titulo(10000), [regra({ ...R1, ativo: false })], null, false],
    ['regra inativa que valeria', titulo(500000), [regra({ ...R1, ativo: false })], null, false],
    ['caso 14: título a receber', titulo(10000, { tipo: 'receber' }), [R1], null, false],
    ['caso 14: regra de Marketing, título sem Marketing', titulo(10000), [DE_MARKETING], null, false],
    [
      'regra de Marketing, título em Ads',
      titulo(1, { rateio: [linha(ADS)] }),
      [DE_MARKETING],
      500000n,
      false,
    ],
    ['regra da Loja, título sem centro', titulo(10000), [DA_LOJA], null, false],
    [
      'regra da Loja, título na Loja Norte',
      titulo(500000, { rateio: [linha(ADS, LOJA_NORTE)] }),
      [DA_LOJA],
      null,
      true,
    ],
  ])('%s', (...caso) => {
    const [, alvo, regras, proxima, naFaixa] = caso;
    const doTitulo = faixas.doTitulo(alvo, regras);
    expect([doTitulo.proxima?.centavos ?? null, doTitulo.naFaixa]).toEqual([proxima, naFaixa]);
  });
});
