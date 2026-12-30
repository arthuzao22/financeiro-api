import { describe, expect, it } from 'vitest';
import type { DadosDaAvulsa, TipoDeAvulsa } from '../../baixas/avulsa.js';
import { capturarRegra, centavos, data } from '../../titulos/__tests__/apoio.js';
import { avulsaDaLinha, type LinhaALancar } from '../avulsa-da-linha.js';

const linha = (valor: number): LinhaALancar => ({
  id: 'linha-1',
  contaId: 'conta-a',
  data: data('2026-12-15'),
  valor: centavos(valor),
});
const COMUM = { contaId: 'conta-a', data: data('2026-12-15') };

describe('avulsaDaLinha (S7.7b)', () => {
  it.each<[TipoDeAvulsa, number, DadosDaAvulsa]>([
    ['tarifa', -1290, { ...COMUM, tipo: 'tarifa', valor: centavos(1290) }],
    ['rendimento', 7750, { ...COMUM, tipo: 'rendimento', valor: centavos(7750) }],
    ['ajuste_saldo', 1000, { ...COMUM, tipo: 'ajuste_saldo', sentido: 'entrada', valor: centavos(1000) }],
    ['ajuste_saldo', -1265, { ...COMUM, tipo: 'ajuste_saldo', sentido: 'saida', valor: centavos(1265) }],
  ])('%s em linha de %i', (tipo, valor, esperada) => {
    expect(avulsaDaLinha(tipo, linha(valor))).toEqual(esperada);
  });

  it.each<[TipoDeAvulsa, number, string]>([
    ['tarifa', 1290, 'entrada'],
    ['rendimento', -1290, 'saida'],
  ])('9: %s em linha de %i → 422 linha_sentido_incompativel', (tipo, valor, sentido) => {
    const recusa = capturarRegra(() => avulsaDaLinha(tipo, linha(valor)));
    const detalhes = { linhaId: 'linha-1', tipo, sentido };
    expect(recusa).toMatchObject({ codigo: 'linha_sentido_incompativel', detalhes });
  });
});
