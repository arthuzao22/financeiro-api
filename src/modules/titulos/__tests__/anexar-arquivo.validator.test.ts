import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { AnexarArquivoValidator } from '../validators/anexar-arquivo.validator.js';

const arquivoId = '019b0000-0000-7000-8000-000000000301';
const movimentacaoId = '019b0000-0000-7000-8000-000000000302';
const validador = new AnexarArquivoValidator();

describe('AnexarArquivoValidator (S6.4f2)', () => {
  it('com movimentacaoId, o tipo é comprovante; sem, qualquer tipo', () => {
    const comprovante = { arquivoId, tipo: 'comprovante', movimentacaoId };
    expect(validador.validar(comprovante)).toEqual(comprovante);
    expect(validador.validar({ arquivoId, tipo: 'nf' })).toEqual({ arquivoId, tipo: 'nf' });
  });

  it.each([
    { arquivoId, tipo: 'boleto', movimentacaoId },
    { arquivoId, tipo: 'comprovante', movimentacaoId: 'x' },
    { arquivoId, tipo: 'comprovante', movimentacaoId: null },
  ])('400: %j', (corpo) => {
    expect(() => validador.validar(corpo)).toThrow(ErroValidacao);
  });
});
