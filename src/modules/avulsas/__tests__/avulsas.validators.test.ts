import { describe, expect, it } from 'vitest';
import { LancarAvulsaValidator } from '../validators/lancar-avulsa.validator.js';
import { TransferirValidator } from '../validators/transferir.validator.js';

const ID = '019b0000-0000-7000-8000-00000000000a';
const COMUM = {
  contaId: ID,
  valor: '10.90',
  dataEfetiva: '2026-12-20',
  descricao: ' Cesta ',
  categoriaId: ID,
};
const AJUSTE = { ...COMUM, tipo: 'ajuste_saldo', sentido: 'saida' };
const TRANSFERENCIA = { contaOrigemId: ID, contaDestinoId: ID, valor: '1.00', dataEfetiva: '2026-12-20' };

describe('LancarAvulsaValidator', () => {
  const validador = new LancarAvulsaValidator();

  it('descrição aparada e centro ausente = null; a justificativa curta passa (422 é do service)', () => {
    expect(validador.validar({ ...COMUM, tipo: 'tarifa' })).toMatchObject({
      descricao: 'Cesta',
      centroDeCustoId: null,
    });
    expect(validador.validar({ ...AJUSTE, justificativa: 'curta' })).toMatchObject({ sentido: 'saida' });
  });

  it.each([
    ['sentido na tarifa', { ...COMUM, tipo: 'tarifa', sentido: 'saida' }],
    ['sentido no rendimento', { ...COMUM, tipo: 'rendimento', sentido: 'entrada' }],
    ['justificativa na tarifa', { ...COMUM, tipo: 'tarifa', justificativa: 'Tarifa do mês' }],
    ['ajuste sem sentido', { ...AJUSTE, sentido: undefined }],
    ['tipo de baixa', { ...COMUM, tipo: 'pagamento' }],
    ['sem tipo', COMUM],
    ['valor zero', { ...COMUM, tipo: 'tarifa', valor: '0' }],
    ['descrição longa', { ...COMUM, tipo: 'tarifa', descricao: 'a'.repeat(201) }],
  ])('recusa %s', (_caso, corpo) => {
    expect(() => validador.validar(corpo)).toThrow();
  });
});

describe('TransferirValidator', () => {
  const validador = new TransferirValidator();

  it('a descrição padrão entra quando falta; vazia é recusada', () => {
    expect(validador.validar(TRANSFERENCIA).descricao).toBe('Transferência entre contas');
    expect(() => validador.validar({ ...TRANSFERENCIA, descricao: '  ' })).toThrow();
  });
});
