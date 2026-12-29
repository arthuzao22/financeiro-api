import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { capturarAppError } from '../../../domain/estados/__tests__/capturar-app-error.js';
import { ConciliarValidator, MAXIMO_POR_LADO } from '../validators/conciliar.validator.js';

const validator = new ConciliarValidator();
const ids = (quantos: number): string[] => Array.from({ length: quantos }, () => randomUUID());
const corpo = (mudancas: object = {}): object => ({
  contaId: randomUUID(),
  linhaIds: ids(1),
  movimentacaoIds: ids(1),
  ...mudancas,
});

describe('ConciliarValidator', () => {
  it('de 1 a 500 por lado', () => {
    const cheio = corpo({ linhaIds: ids(MAXIMO_POR_LADO), movimentacaoIds: ids(MAXIMO_POR_LADO) });
    expect(validator.validar(cheio)).toEqual(cheio);
    expect(MAXIMO_POR_LADO).toBe(500);
  });

  const id = randomUUID();
  it.each([
    ...['linhaIds', 'movimentacaoIds'].flatMap((lado): [string, object][] => [
      [`${lado} ausente`, { [lado]: undefined }],
      [`${lado} vazia`, { [lado]: [] }],
      [`${lado} com 501`, { [lado]: ids(MAXIMO_POR_LADO + 1) }],
      [`${lado} com repetido`, { [lado]: [id, id] }],
      [`${lado} com repetido em maiúsculas`, { [lado]: [id, id.toUpperCase()] }],
      [`${lado} com o que não é id`, { [lado]: [1] }],
    ]),
    ['justificativa', { justificativa: 'Conferido com o extrato' }],
    ['parcelaIds', { parcelaIds: ids(1) }],
  ])('400 validacao: %s', (_caso, mudancas) => {
    const { status, codigo } = capturarAppError(() => validator.validar(corpo(mudancas)));
    expect([status, codigo]).toEqual([400, 'validacao']);
  });
});
