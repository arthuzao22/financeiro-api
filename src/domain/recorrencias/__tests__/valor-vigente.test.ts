import { describe, expect, it } from 'vitest';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { Dinheiro } from '../../valores/dinheiro.js';
import { valorAtual, type ValorComVigencia, valorVigente } from '../valor-vigente.js';

const desde = (vigenteDesde: string, centavos: bigint): ValorComVigencia => ({
  valor: Dinheiro.deCentavos(centavos),
  vigenteDesde: DataDeNegocio.deTexto(vigenteDesde),
});
/** Aluguel de 1.500,00, que sobe para 1.620,35 em 01/06 e cai para 1.600,00 em 10/09; fora de ordem. */
const HISTORICO = [
  desde('2027-06-01', 162_035n),
  desde('2027-01-10', 150_000n),
  desde('2027-09-10', 160_000n),
];

describe('valorVigente', () => {
  it.each([
    ['2027-01-10', 150_000n],
    ['2027-05-31', 150_000n],
    ['2027-06-01', 162_035n],
    ['2027-09-09', 162_035n],
    ['2027-09-10', 160_000n],
    ['2030-01-10', 160_000n],
  ])('vencimento em %s → %s centavos', (vencimento, centavos) => {
    expect(valorVigente(HISTORICO, DataDeNegocio.deTexto(vencimento)).centavos).toBe(centavos);
  });

  it('antes do primeiro valor, ou sem nenhum, é erro de programação', () => {
    expect(() => valorVigente(HISTORICO, DataDeNegocio.deTexto('2027-01-09'))).toThrow('sem valor vigente');
    expect(() => valorVigente([], DataDeNegocio.deTexto('2027-01-10'))).toThrow('sem valor vigente');
  });
});

describe('valorAtual', () => {
  it('o vigente na próxima data; sem ela, o último do histórico', () => {
    expect(valorAtual(HISTORICO, DataDeNegocio.deTexto('2027-02-10')).centavos).toBe(150_000n);
    expect(valorAtual(HISTORICO, null).centavos).toBe(160_000n);
  });
});
