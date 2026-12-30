import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { capturarAppError } from '../../../domain/estados/__tests__/capturar-app-error.js';
import { DesfazerConciliacaoValidator } from '../validators/desfazer-conciliacao.validator.js';
import { IdDaConciliacaoValidator } from '../validators/id-da-conciliacao.validator.js';

const recusaDe = (validar: () => unknown): unknown[] => {
  const { status, codigo } = capturarAppError(validar);
  return [status, codigo];
};

describe('DesfazerConciliacaoValidator', () => {
  const validator = new DesfazerConciliacaoValidator();

  it('apara a justificativa; ausente ou curta passa, porque a recusa é do executor (422)', () => {
    expect(validator.validar({ justificativa: '  Linha do outro pagamento ' })).toEqual({
      justificativa: 'Linha do outro pagamento',
    });
    expect(validator.validar({ justificativa: 'x'.repeat(500) }).justificativa).toHaveLength(500);
    expect(validator.validar({})).toEqual({});
    expect(validator.validar({ justificativa: '' })).toEqual({ justificativa: '' });
  });

  it.each([
    ['501 caracteres', { justificativa: 'x'.repeat(501) }],
    ['caractere de controle', { justificativa: 'Linha do\u0000 outro pagamento' }],
    ['não é texto', { justificativa: 1 }],
    ['versao', { justificativa: 'Linha do outro pagamento', versao: 1 }],
    ['linhaIds', { justificativa: 'Linha do outro pagamento', linhaIds: [randomUUID()] }],
  ])('400 validacao: %s', (_caso, corpo) => {
    expect(recusaDe(() => validator.validar(corpo))).toEqual([400, 'validacao']);
  });
});

it('IdDaConciliacaoValidator: só uuid', () => {
  const id = randomUUID();
  const validator = new IdDaConciliacaoValidator();
  expect(validator.validar({ id })).toEqual({ id });
  expect(recusaDe(() => validator.validar({ id: '1' }))).toEqual([400, 'validacao']);
});
