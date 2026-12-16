import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { ChavePix, TIPOS_DE_CHAVE_PIX, type TipoDeChavePix } from '../chave-pix.js';
import { paraJsonCanonico } from '../dados-bancarios.js';

const VALIDAS: readonly (readonly [TipoDeChavePix, string, string])[] = [
  ['cpf', '529.982.247-25', '52998224725'],
  ['cnpj', '11.222.333/0001-81', '11222333000181'],
  ['cnpj', '12.abc.345/01de-35', '12ABC34501DE35'],
  ['email', '  Financeiro@Empresa.COM.br ', 'financeiro@empresa.com.br'],
  ['telefone', '+55 (11) 98765-4321', '+5511987654321'],
  ['telefone', '+551133334444', '+551133334444'],
  ['aleatoria', '123E4567-E89B-12D3-A456-426614174000', '123e4567-e89b-12d3-a456-426614174000'],
];

const INVALIDAS: readonly (readonly [TipoDeChavePix, string])[] = [
  ['cpf', '529.982.247-24'],
  ['cpf', '11.222.333/0001-81'],
  ['cnpj', '52998224725'],
  ['cnpj', '11.222.333/0001-82'],
  ['email', 'sem-arroba.com'],
  ['email', `${'a'.repeat(70)}@empresa.com`],
  ['telefone', '11987654321'],
  ['telefone', '+1 555 123 4567'],
  ['telefone', '+55119876543210'],
  ['aleatoria', '123e4567e89b12d3a456426614174000'],
  ['aleatoria', 'nao-e-uuid'],
];

describe('ChavePix', () => {
  it('os cinco tipos do Bacen', () => {
    expect(TIPOS_DE_CHAVE_PIX).toEqual(['cpf', 'cnpj', 'email', 'telefone', 'aleatoria']);
  });

  it.each(VALIDAS)('%s "%s" vale e sai normalizada como "%s"', (tipo, entrada, normalizada) => {
    expect(ChavePix.ehValida(tipo, entrada)).toBe(true);
    const chave = ChavePix.criar(tipo, entrada);
    expect([chave.tipo, chave.valor]).toEqual([tipo, normalizada]);
  });

  it.each(INVALIDAS)('%s "%s" é recusada (400 chave_pix_invalida)', (tipo, entrada) => {
    expect(ChavePix.ehValida(tipo, entrada)).toBe(false);
    expect(() => ChavePix.criar(tipo, entrada)).toThrow(ErroValidacao);
    try {
      ChavePix.criar(tipo, entrada);
    } catch (erro) {
      expect(erro).toMatchObject({ codigo: 'chave_pix_invalida' });
    }
  });
});

describe('paraJsonCanonico', () => {
  it('mesma ordem de chaves, qualquer que seja a ordem do objeto', () => {
    const fora = {
      chavePix: null,
      tipoChavePix: null,
      tipoConta: 'corrente',
      conta: '123-4',
      agencia: '0001',
      banco: '001',
    } as const;
    expect(paraJsonCanonico(fora)).toBe(
      '{"banco":"001","agencia":"0001","conta":"123-4","tipoConta":"corrente","tipoChavePix":null,"chavePix":null}',
    );
  });
});
