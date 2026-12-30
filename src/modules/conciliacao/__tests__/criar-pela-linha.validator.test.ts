import { describe, expect, it } from 'vitest';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { CriarPelaLinhaValidator } from '../validators/criar-pela-linha.validator.js';

const validador = new CriarPelaLinhaValidator();
const categoriaId = novoUuidV7();
const TARIFA = { tipo: 'tarifa', descricao: 'Cesta de serviços', categoriaId };

describe('CriarPelaLinhaValidator', () => {
  it('centro ausente vira null; a justificativa só existe no ajuste e pode faltar (422 no service)', () => {
    expect(validador.validar(TARIFA)).toEqual({ ...TARIFA, centroDeCustoId: null });
    const ajuste = { ...TARIFA, tipo: 'ajuste_saldo' };
    expect(validador.validar(ajuste)).toMatchObject({ tipo: 'ajuste_saldo', centroDeCustoId: null });
  });

  it.each([
    ['contaId', { contaId: novoUuidV7() }],
    ['valor', { valor: '1.00' }],
    ['dataEfetiva', { dataEfetiva: '2026-12-15' }],
    ['sentido', { sentido: 'saida' }],
    ['origem', { origem: 'conciliacao' }],
    ['justificativa na tarifa', { justificativa: 'Contagem do caixa' }],
    ['sentido no ajuste', { tipo: 'ajuste_saldo', sentido: 'saida' }],
    ['outro tipo', { tipo: 'pagamento' }],
    ['descrição vazia', { descricao: ' ' }],
    ['descrição ausente', { descricao: undefined }],
  ])('10: %s → 400', (_caso, corpo) => {
    expect(() => validador.validar({ ...TARIFA, ...corpo })).toThrow(
      expect.objectContaining({ codigo: 'validacao' }),
    );
  });
});
