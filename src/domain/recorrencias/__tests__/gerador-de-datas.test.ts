import { describe, expect, it } from 'vitest';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { type CamposDaRecorrencia, GeradorDeDatas } from '../gerador-de-datas.js';
import type { IntervaloDaRecorrencia } from '../montador-de-frequencia.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);

type Campos = Partial<CamposDaRecorrencia>;
const gerador = (inicio: string, campos: Campos = {}): GeradorDeDatas =>
  GeradorDeDatas.criar({
    frequencia: 'mensal',
    intervalo: null,
    diaDeReferencia: null,
    fim: null,
    ocorrenciasMax: null,
    ...campos,
    inicio: data(inicio),
  });

/** Como o job anda: gera uma, conta e pede a seguinte. */
function primeiras(datas: GeradorDeDatas, quantas: number): string[] {
  const saida: string[] = [];
  let proxima = datas.aPartirDe(data('0001-01-01'), 0);
  while (proxima !== null && saida.length < quantas) {
    saida.push(proxima.paraTexto());
    proxima = datas.depoisDe(proxima, saida.length);
  }
  return saida;
}

const personalizada = (unidade: IntervaloDaRecorrencia['unidade'], quantidade: number): Campos => ({
  frequencia: 'personalizada',
  intervalo: { unidade, quantidade },
});
const motivo = (qual: string): unknown =>
  expect.objectContaining({ codigo: 'recorrencia_invalida', detalhes: { motivo: qual } });

describe('GeradorDeDatas: cada frequência', () => {
  const CASOS: readonly (readonly [string, string, Campos, readonly string[]])[] = [
    [
      'semanal, virando o ano',
      '2026-12-21',
      { frequencia: 'semanal' },
      ['2026-12-21', '2026-12-28', '2027-01-04'],
    ],
    ['mensal', '2027-11-10', {}, ['2027-11-10', '2027-12-10', '2028-01-10']],
    [
      'mensal no dia 31: último dia do mês curto, e volta ao 31',
      '2027-01-31',
      {},
      ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31'],
    ],
    ['mensal no dia 30, em ano bissexto', '2028-01-30', {}, ['2028-01-30', '2028-02-29', '2028-03-30']],
    [
      'mensal desde 28/02 com referência 31: sempre no fim do mês',
      '2027-02-28',
      { diaDeReferencia: 31 },
      ['2027-02-28', '2027-03-31', '2027-04-30'],
    ],
    [
      'mensal desde 28/02 sem referência: dia 28',
      '2027-02-28',
      {},
      ['2027-02-28', '2027-03-28', '2027-04-28'],
    ],
    [
      'anual em 29/02: 28 fora do bissexto, e volta ao 29',
      '2028-02-29',
      { frequencia: 'anual' },
      ['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29'],
    ],
    ['a cada 45 dias', '2027-01-15', personalizada('dias', 45), ['2027-01-15', '2027-03-01', '2027-04-15']],
    [
      'a cada 2 semanas',
      '2027-02-20',
      personalizada('semanas', 2),
      ['2027-02-20', '2027-03-06', '2027-03-20'],
    ],
    [
      'a cada 3 meses, no dia 31',
      '2027-08-31',
      personalizada('meses', 3),
      ['2027-08-31', '2027-11-30', '2028-02-29', '2028-05-31'],
    ],
  ];

  it.each(CASOS)('%s', (...[, inicio, campos, esperadas]) => {
    expect(primeiras(gerador(inicio, campos), esperadas.length)).toEqual(esperadas);
  });
});

describe('GeradorDeDatas: fim', () => {
  it('12 ocorrências mensais: exatamente 12 datas', () => {
    const datas = primeiras(gerador('2027-01-31', { ocorrenciasMax: 12 }), 99);
    expect(datas).toHaveLength(12);
    expect(datas.at(-1)).toBe('2027-12-31');
  });

  it('a data final entra; a véspera dela deixa a última de fora', () => {
    expect(primeiras(gerador('2027-01-10', { fim: data('2027-03-10') }), 99)).toHaveLength(3);
    expect(primeiras(gerador('2027-01-10', { fim: data('2027-03-09') }), 99)).toHaveLength(2);
    expect(primeiras(gerador('2027-01-10', { fim: data('2027-01-10') }), 99)).toEqual(['2027-01-10']);
  });

  it('esgotada a quantidade, não calcula outra data: a última pode ser no fim do calendário', () => {
    expect(primeiras(gerador('9999-12-20', { ocorrenciasMax: 1 }), 99)).toEqual(['9999-12-20']);
  });

  it('a quantidade conta os títulos gerados: o que a pausa pulou não gasta', () => {
    const datas = gerador('2027-01-10', { ocorrenciasMax: 3 });
    expect(datas.aPartirDe(data('2027-08-01'), 2)?.paraTexto()).toBe('2027-08-10');
    expect(datas.aPartirDe(data('2027-08-01'), 3)).toBeNull();
  });
});

describe('GeradorDeDatas: de onde seguir', () => {
  it.each([
    ['antes do início', '2026-01-01', '2027-01-31'],
    ['no início', '2027-01-31', '2027-01-31'],
    ['no dia de uma data', '2027-02-28', '2027-02-28'],
    ['no dia seguinte', '2027-03-01', '2027-03-31'],
    ['na véspera', '2027-03-30', '2027-03-31'],
    ['anos depois', '2040-02-29', '2040-02-29'],
  ])('%s: %s → %s', (_nome, desde, esperada) => {
    expect(gerador('2027-01-31').aPartirDe(data(desde), 0)?.paraTexto()).toBe(esperada);
  });

  it('retomada não gera retroativos: a data de hoje ainda vale, e a de ontem não', () => {
    const datas = gerador('2027-01-10');
    expect(datas.aPartirDe(data('2027-05-10'), 1)?.paraTexto()).toBe('2027-05-10');
    expect(datas.aPartirDe(data('2027-05-11'), 1)?.paraTexto()).toBe('2027-06-10');
  });

  it('partir de qualquer dia dá a mesma data que andar uma a uma', () => {
    const opcoes: readonly Campos[] = [
      {},
      { frequencia: 'semanal' },
      { frequencia: 'anual' },
      personalizada('dias', 45),
      personalizada('meses', 5),
    ];
    for (const campos of opcoes) {
      const datas = gerador('2027-01-31', campos);
      const todas = primeiras(datas, 120);
      for (let dias = 0; dias < 800; dias += 1) {
        const desde = data('2027-01-31').somarDias(dias).paraTexto();
        expect(datas.aPartirDe(data(desde), 0)?.paraTexto()).toBe(todas.find((uma) => uma >= desde));
      }
    }
  });
});

describe('GeradorDeDatas: recusas', () => {
  const CASOS: readonly (readonly [string, Campos])[] = [
    ['intervalo_obrigatorio', { frequencia: 'personalizada' }],
    ['intervalo_so_na_personalizada', { intervalo: { unidade: 'meses', quantidade: 1 } }],
    ['intervalo_fora_da_faixa', personalizada('dias', 0)],
    ['intervalo_fora_da_faixa', personalizada('dias', 366)],
    ['intervalo_fora_da_faixa', personalizada('semanas', 53)],
    ['intervalo_fora_da_faixa', personalizada('meses', 61)],
    ['intervalo_fora_da_faixa', personalizada('meses', 1.5)],
    ['dia_de_referencia_so_em_meses', { frequencia: 'semanal', diaDeReferencia: 10 }],
    ['dia_de_referencia_fora_da_faixa', { diaDeReferencia: 0 }],
    ['dia_de_referencia_fora_da_faixa', { diaDeReferencia: 32 }],
    ['dia_de_referencia_fora_da_faixa', { diaDeReferencia: 1.5 }],
    ['dia_de_referencia_diferente_do_inicio', { diaDeReferencia: 11 }],
    ['fim_e_quantidade', { fim: data('2027-12-10'), ocorrenciasMax: 3 }],
    ['fim_antes_do_inicio', { fim: data('2027-01-09') }],
    ['quantidade_fora_da_faixa', { ocorrenciasMax: 0 }],
    ['quantidade_fora_da_faixa', { ocorrenciasMax: 361 }],
    ['quantidade_fora_da_faixa', { ocorrenciasMax: 2.5 }],
  ];

  it.each(CASOS)('%s', (qual, campos) => {
    expect(() => gerador('2027-01-10', campos)).toThrow(motivo(qual));
  });

  it('os limites das faixas entram', () => {
    for (const campos of [
      personalizada('dias', 365),
      personalizada('semanas', 52),
      personalizada('meses', 60),
    ]) {
      expect(primeiras(gerador('2027-01-10', campos), 2)).toHaveLength(2);
    }
    expect(primeiras(gerador('2027-01-10', { ocorrenciasMax: 360 }), 999)).toHaveLength(360);
  });
});
