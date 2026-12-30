import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { capturarAppError } from '../../../domain/estados/__tests__/capturar-app-error.js';
import {
  AceitarSugestoesValidator,
  MAXIMO_DE_PARES_DO_LOTE,
} from '../validators/aceitar-sugestoes.validator.js';

const validator = new AceitarSugestoesValidator();
const par = (mudancas: object = {}): object => ({
  linhaId: randomUUID(),
  movimentacaoId: randomUUID(),
  ...mudancas,
});
const pares = (quantos: number): object[] => Array.from({ length: quantos }, () => par());
const contaId = randomUUID();

describe('AceitarSugestoesValidator', () => {
  it('de 1 a 100 pares', () => {
    const cheio = { contaId, pares: pares(MAXIMO_DE_PARES_DO_LOTE) };
    expect(validator.validar(cheio)).toEqual(cheio);
    expect(MAXIMO_DE_PARES_DO_LOTE).toBe(100);
  });

  const id = randomUUID();
  it.each([
    ['sem conta', { contaId: undefined }],
    ['sem pares', { pares: undefined }],
    ['nenhum par', { pares: [] }],
    ['101 pares', { pares: pares(MAXIMO_DE_PARES_DO_LOTE + 1) }],
    ['linha repetida', { pares: [par({ linhaId: id }), par({ linhaId: id.toUpperCase() })] }],
    ['movimentação repetida', { pares: [par({ movimentacaoId: id }), par({ movimentacaoId: id })] }],
    ['par sem movimentação', { pares: [par({ movimentacaoId: undefined })] }],
    ['campo a mais no par', { pares: [par({ confianca: 'alta' })] }],
    ['campo a mais no corpo', { justificativa: 'Conferido com o extrato' }],
  ])('400 validacao: %s', (_caso, mudancas) => {
    const corpo = { contaId, pares: pares(1), ...mudancas };
    const { status, codigo } = capturarAppError(() => validator.validar(corpo));
    expect([status, codigo]).toEqual([400, 'validacao']);
  });
});
