import { describe, expect, it } from 'vitest';
import { capturarRegra, centavos, data } from '../../titulos/__tests__/apoio.js';
import { Avulsa, type DadosDaAvulsa } from '../avulsa.js';

const HOJE = data('2026-12-26');
const COMUM = { contaId: 'conta-a', valor: centavos(1090), data: HOJE };

describe('Avulsa (D84 c, d)', () => {
  it.each<[DadosDaAvulsa, [sentido: string, natureza: string, acao: string]]>([
    [{ ...COMUM, tipo: 'tarifa' }, ['saida', 'financeira', 'movimentacao.lancar_tarifa']],
    [{ ...COMUM, tipo: 'rendimento' }, ['entrada', 'financeira', 'movimentacao.lancar_rendimento']],
    [
      { ...COMUM, tipo: 'ajuste_saldo', sentido: 'entrada' },
      ['entrada', 'patrimonial', 'movimentacao.ajustar_saldo'],
    ],
    [
      { ...COMUM, tipo: 'ajuste_saldo', sentido: 'saida' },
      ['saida', 'patrimonial', 'movimentacao.ajustar_saldo'],
    ],
  ])('%o', (dados, [sentido, natureza, acao]) => {
    const avulsa = Avulsa.lancar(dados, HOJE);
    const { contaId, valor } = COMUM;
    const esperada = { tipo: dados.tipo, contaId, valor, sentido, dataEfetiva: HOJE };
    expect(avulsa.movimentacao).toEqual(esperada);
    expect([avulsa.naturezaExigida, avulsa.acao]).toEqual([natureza, acao]);
  });

  it.each<[DadosDaAvulsa, 'manual' | 'conciliacao' | undefined, boolean]>([
    [{ ...COMUM, tipo: 'tarifa' }, undefined, true],
    [{ ...COMUM, tipo: 'tarifa' }, 'manual', true],
    [{ ...COMUM, tipo: 'tarifa' }, 'conciliacao', false],
    [{ ...COMUM, tipo: 'tarifa', valor: centavos(5_000_000) }, 'conciliacao', false],
    [{ ...COMUM, tipo: 'ajuste_saldo', sentido: 'saida' }, 'manual', true],
    [{ ...COMUM, tipo: 'ajuste_saldo', sentido: 'saida' }, 'conciliacao', true],
    [{ ...COMUM, tipo: 'ajuste_saldo', sentido: 'entrada' }, 'conciliacao', false],
    [{ ...COMUM, tipo: 'rendimento' }, 'manual', false],
  ])('D84 f, D90, D99: %o de origem %s passa por aprovação? %s', (dados, origem, passa) => {
    const avulsa = Avulsa.lancar(dados, HOJE, origem);
    expect([avulsa.passaPorAprovacao, avulsa.origem]).toEqual([passa, origem ?? 'manual']);
  });

  it('RN-03: amanhã → 422 data_efetiva_futura; zero é erro de programação', () => {
    const amanha = { ...COMUM, tipo: 'tarifa', data: data('2026-12-27') } as const;
    const recusa = { codigo: 'data_efetiva_futura', detalhes: { hoje: '2026-12-26' } };
    expect(capturarRegra(() => Avulsa.lancar(amanha, HOJE))).toMatchObject(recusa);
    const zerada = { ...COMUM, tipo: 'tarifa', valor: centavos(0) } as const;
    expect(() => Avulsa.lancar(zerada, HOJE)).toThrow('valor não positivo');
  });
});
