import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { IdDoTituloEmAprovacaoValidator } from '../validators/id-do-titulo-em-aprovacao.validator.js';
import { ListarAprovacoesValidator } from '../validators/listar-aprovacoes.validator.js';

const ID = '019b0000-0000-7000-8000-00000000000a';

describe('ListarAprovacoesValidator', () => {
  const validador = new ListarAprovacoesValidator();

  it('sem filtro: só o limite padrão', () => {
    expect(validador.validar({})).toEqual({ limite: 50 });
  });

  it('valores viram Dinheiro; mínimo igual ao máximo vale', () => {
    const entrada = validador.validar({
      pessoaId: ID.toUpperCase(),
      vencimentoAte: '2027-03-10',
      valorMinimo: '5000',
      valorMaximo: '5000.00',
      limite: '7',
    });
    expect(entrada).toMatchObject({ pessoaId: ID, vencimentoAte: '2027-03-10', limite: 7 });
    expect(entrada.valorMinimo?.paraDecimal()).toBe('5000.00');
  });

  it.each([
    ['mínimo maior que o máximo', { valorMinimo: '5000.01', valorMaximo: '5000' }],
    ['valor com vírgula', { valorMinimo: '10,5' }],
    ['mínimo inválido com máximo válido', { valorMinimo: 'abc', valorMaximo: '10' }],
    ['máximo inválido com mínimo válido', { valorMinimo: '10', valorMaximo: 'abc' }],
    ['valor negativo', { valorMaximo: '-1' }],
    ['data inexistente', { vencimentoAte: '2027-02-30' }],
    ['pessoaId que não é uuid', { pessoaId: 'x' }],
    ['limite acima do teto', { limite: '201' }],
    ['campo desconhecido', { organizacaoId: ID }],
  ])('recusa %s', (_caso, consulta) => {
    expect(() => validador.validar(consulta)).toThrow(ErroValidacao);
  });

  it(':id do título é uuid', () => {
    const id = new IdDoTituloEmAprovacaoValidator();
    expect(id.validar({ id: ID })).toEqual({ id: ID });
    expect(() => id.validar({ id: 'x' })).toThrow(ErroValidacao);
  });
});
