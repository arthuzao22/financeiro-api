import { expect, it } from 'vitest';
import { capturarAppError } from '../../../domain/estados/__tests__/capturar-app-error.js';
import { ListarExtratosValidator } from '../validators/listar-extratos.validator.js';

const validator = new ListarExtratosValidator();
const contaId = '019b0000-0000-7000-8000-000000000001';

it('só a conta: 50 por página, sem filtro', () => {
  expect(validator.validar({ contaId })).toEqual({ contaId, limite: 50 });
});

it.each([
  { situacao: 'pendente' },
  { situacao: 'conciliada' },
  { situacao: 'anulada' },
  { inicio: '2026-12-01' },
  { fim: '2026-12-01' },
  { inicio: '2026-12-01', fim: '2026-12-01' },
])('vale %j', (filtros) => {
  expect(validator.validar({ contaId, limite: '200', ...filtros })).toEqual({
    contaId,
    limite: 200,
    ...filtros,
  });
});

it.each([
  ['sem conta', { contaId: undefined }],
  ['conta fora do formato', { contaId: '1' }],
  ['situação desconhecida', { situacao: 'desfeita' }],
  ['fim antes do início', { inicio: '2026-12-02', fim: '2026-12-01' }],
  ['data que não existe', { inicio: '2026-02-30', fim: '2026-01-01' }],
  ['limite acima do teto', { limite: '201' }],
  ['limite zero', { limite: '0' }],
  ['campo a mais', { busca: 'PIX' }],
])('400 validacao: %s', (_caso, mudancas) => {
  const { status, codigo } = capturarAppError(() => validator.validar({ contaId, ...mudancas }));
  expect([status, codigo]).toEqual([400, 'validacao']);
});
