import { describe, expect, it } from 'vitest';
import type { TipoDoTitulo } from '../../titulos/titulo.maquina.js';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { Dinheiro } from '../../valores/dinheiro.js';
import { descontoAumentou, valorDiminuiu } from '../justificativa-da-recorrencia.js';
import { exigirVigenciaLivre, vigenciaSeguinte } from '../valores-da-recorrencia.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const reais = (texto: string): Dinheiro => Dinheiro.deTexto(texto);
const valores = ['2027-06-10', '2027-01-10', '2027-03-10'].map((desde) => ({
  valor: reais('10.00'),
  vigenteDesde: data(desde),
}));

describe('vigência (D118 f)', () => {
  const recorrencia = { inicio: data('2027-01-10'), fim: data('2027-12-10'), valores };

  it.each([
    ['2027-01-09', { codigo: 'recorrencia_invalida', detalhes: { motivo: 'vigencia_antes_do_inicio' } }],
    ['2027-12-11', { codigo: 'recorrencia_invalida', detalhes: { motivo: 'vigencia_depois_do_fim' } }],
    ['2027-03-10', { codigo: 'recorrencia_vigencia_repetida' }],
  ])('%s é recusada', (desde, esperado) => {
    expect(() => {
      exigirVigenciaLivre(data(desde), recorrencia);
    }).toThrow(expect.objectContaining(esperado));
  });

  it('o último dia vale, e sem fim não há limite', () => {
    expect(() => {
      exigirVigenciaLivre(data('2027-12-10'), recorrencia);
      exigirVigenciaLivre(data('2040-01-01'), { ...recorrencia, fim: null });
    }).not.toThrow();
  });

  it.each([
    ['2027-01-10', '2027-03-10'],
    ['2027-03-11', '2027-06-10'],
    ['2027-06-10', undefined],
  ])('depois de %s vem %s', (desde, esperada) => {
    expect(vigenciaSeguinte(data(desde), valores)?.paraTexto()).toBe(esperada);
  });
});

describe('o que pede justificativa a receber (RN-17, D94, D118 g)', () => {
  type Gravado = readonly [desconto: string, descontoDias: number | null];
  const desconto = ([texto, descontoDias]: Gravado): Parameters<typeof descontoAumentou>[1] => ({
    desconto: reais(texto),
    descontoDias,
  });
  interface Caso {
    readonly caso: string;
    readonly tipo?: TipoDoTitulo;
    readonly antes: Gravado;
    readonly depois: Gravado;
    readonly exige: boolean;
  }

  it.each<Caso>([
    { caso: 'criar', antes: ['0', null], depois: ['0.01', 5], exige: true },
    { caso: 'aumentar', antes: ['5', 5], depois: ['5.01', 5], exige: true },
    { caso: 'aumentar encurtando o prazo', antes: ['5', 5], depois: ['6', 9], exige: true },
    { caso: 'mais prazo, um dia', antes: ['5', 5], depois: ['5', 4], exige: true },
    { caso: 'mais prazo com desconto menor', antes: ['5', 5], depois: ['1', 0], exige: true },
    { caso: 'igual', antes: ['5', 5], depois: ['5', 5], exige: false },
    { caso: 'diminuir', antes: ['5', 5], depois: ['4.99', 5], exige: false },
    { caso: 'encurtar o prazo', antes: ['5', 5], depois: ['5', 6], exige: false },
    { caso: 'tirar', antes: ['5', 5], depois: ['0', null], exige: false },
    { caso: 'a pagar', tipo: 'pagar', antes: ['0', null], depois: ['5', 0], exige: false },
  ])('$caso → $exige', ({ tipo = 'receber', antes, depois, exige }) => {
    expect(descontoAumentou(tipo, desconto(antes), desconto(depois))).toBe(exige);
  });

  it('valor: só um centavo a menos, e só a receber', () => {
    const [cem, menos] = [reais('100.00'), reais('99.99')];
    const casos = [
      valorDiminuiu('receber', cem, menos),
      valorDiminuiu('receber', cem, cem),
      valorDiminuiu('receber', menos, cem),
      valorDiminuiu('pagar', cem, menos),
    ];
    expect(casos).toEqual([true, false, false, false]);
  });
});
