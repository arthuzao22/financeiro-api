// D85 d a h: cenários 1 a 7 do parecer, em centavos. A conta C tem 100000 de saldo inicial e corte em
// 01/12/2026.
import { describe, expect, it } from 'vitest';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { Dinheiro } from '../../valores/dinheiro.js';
import { Periodo } from '../../valores/periodo.js';
import {
  cabeNoExtrato,
  extratoDaConta,
  type ExtratoDaConta,
  type MovimentoDoDia,
  periodoDoExtrato,
} from '../extrato-da-conta.js';

const dia = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const centavos = (valor: bigint): Dinheiro => Dinheiro.deCentavos(valor);
const CORTE = dia('2026-12-01');

const movimento = (data: string, entradas: bigint, saidas: bigint): MovimentoDoDia => ({
  data: dia(data),
  entradas: centavos(entradas),
  saidas: centavos(saidas),
  quantidade: 1,
});

const DIA_03 = movimento('2026-12-03', 50_000n, 1_290n);
const DIA_10 = movimento('2026-12-10', 0n, 102_000n);
const DIA_15 = movimento('2026-12-15', 102_000n, 0n);
const DIA_20 = movimento('2026-12-20', 0n, 30_000n);

/** `[data, saldo]` de cada dia. */
const saldos = ({ dias }: ExtratoDaConta): unknown[] =>
  dias.map(({ data, saldo }) => [data.paraTexto(), saldo.centavos]);

const totais = ({ saldoAnterior, entradas, saidas, saldoFinal }: ExtratoDaConta): bigint[] =>
  [saldoAnterior, entradas, saidas, saldoFinal].map((valor) => valor.centavos);

describe('saldo por dia', () => {
  it('1: sem movimento, o saldo final é o anterior', () => {
    const extrato = extratoDaConta(centavos(100_000n), []);
    expect(totais(extrato)).toEqual([100_000n, 0n, 0n, 100_000n]);
    expect(extrato.dias).toEqual([]);
  });

  it('2: dezembro inteiro, com a estornada e o estorno cada um no seu dia', () => {
    const extrato = extratoDaConta(centavos(100_000n), [DIA_03, DIA_10, DIA_15, DIA_20]);
    expect(saldos(extrato)).toEqual([
      ['2026-12-03', 148_710n],
      ['2026-12-10', 46_710n],
      ['2026-12-15', 148_710n],
      ['2026-12-20', 118_710n],
    ]);
    expect(totais(extrato)).toEqual([100_000n, 152_000n, 133_290n, 118_710n]);
  });

  it('3: 04 a 10/12, a partir do saldo do dia 03', () => {
    const extrato = extratoDaConta(centavos(148_710n), [DIA_10]);
    expect(totais(extrato)).toEqual([148_710n, 0n, 102_000n, 46_710n]);
    expect(saldos(extrato)).toEqual([['2026-12-10', 46_710n]]);
  });

  it('4: a entrada em data passada muda o saldo de todos os dias seguintes', () => {
    const dias = [DIA_03, movimento('2026-12-05', 1_000n, 0n), DIA_10, DIA_15, DIA_20];
    expect(saldos(extratoDaConta(centavos(100_000n), dias))).toEqual([
      ['2026-12-03', 148_710n],
      ['2026-12-05', 149_710n],
      ['2026-12-10', 47_710n],
      ['2026-12-15', 149_710n],
      ['2026-12-20', 119_710n],
    ]);
  });

  it('o saldo pode ficar negativo e passar do que cabe na coluna', () => {
    const teto = 999_999_999_999_999n;
    const dias = [movimento('2026-12-03', 0n, teto), movimento('2026-12-04', 0n, teto)];
    expect(extratoDaConta(centavos(-1n), dias).saldoFinal.centavos).toBe(-2n * teto - 1n);
  });
});

describe('período', () => {
  const periodoDe = (inicio: string, fim: string): string =>
    periodoDoExtrato(Periodo.deTextos(inicio, fim), CORTE).toString();

  it('5: início antes do corte vira o corte', () => {
    expect(periodoDe('2026-11-15', '2026-12-03')).toBe('2026-12-01..2026-12-03');
    expect(periodoDe('2026-11-15', '2026-12-01')).toBe('2026-12-01..2026-12-01');
  });

  it('início no corte ou depois fica como veio, e o fim pode ser no futuro', () => {
    expect(periodoDe('2026-12-01', '2027-11-30')).toBe('2026-12-01..2027-11-30');
    expect(periodoDe('2026-12-02', '2026-12-02')).toBe('2026-12-02..2026-12-02');
  });

  it('6: fim na véspera do corte é recusado', () => {
    expect(() => periodoDe('2026-11-01', '2026-11-30')).toThrow(
      expect.objectContaining({
        codigo: 'extrato_antes_do_corte',
        detalhes: { dataSaldoInicial: '2026-12-01' },
      }),
    );
  });

  it('7: até 366 dias, contando os dois', () => {
    expect(cabeNoExtrato(dia('2026-01-01'), dia('2027-01-01'))).toBe(true);
    expect(cabeNoExtrato(dia('2026-01-01'), dia('2027-01-02'))).toBe(false);
    expect(cabeNoExtrato(dia('2028-01-01'), dia('2028-12-31'))).toBe(true);
  });
});
