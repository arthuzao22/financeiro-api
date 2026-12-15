// S2.4a · formato da entrada das rotas /auth/segundo-fator (D36): TOTP de 6 dígitos e
// verificar com `codigo` XOR `codigoRecuperacao`, objeto estrito.
import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { CodigoDoSegundoFatorValidator } from '../validators/codigo-do-segundo-fator.validator.js';
import { VerificarSegundoFatorValidator } from '../validators/verificar-segundo-fator.validator.js';

const codigo = new CodigoDoSegundoFatorValidator();
const verificar = new VerificarSegundoFatorValidator();

describe('CodigoDoSegundoFatorValidator', () => {
  it('aceita 6 dígitos, inclusive com zeros à esquerda', () => {
    expect(codigo.validar({ codigo: '012345' })).toEqual({ codigo: '012345' });
  });

  it.each([
    ['5 dígitos', { codigo: '12345' }],
    ['7 dígitos', { codigo: '1234567' }],
    ['letras', { codigo: '12a456' }],
    ['espaço', { codigo: '123 456' }],
    ['número em vez de texto', { codigo: 123456 }],
    ['vazio', {}],
    ['campo extra', { codigo: '123456', extra: true }],
    ['codigoRecuperacao', { codigoRecuperacao: 'abcde-fghjk' }],
  ])('recusa %s', (_nome, corpo) => {
    expect(() => codigo.validar(corpo)).toThrow(ErroValidacao);
  });
});

describe('VerificarSegundoFatorValidator', () => {
  it('só o TOTP → { codigo }', () => {
    expect(verificar.validar({ codigo: '654321' })).toEqual({ codigo: '654321' });
  });

  it('só a recuperação → { codigoRecuperacao } (o formato fino fica no domínio)', () => {
    expect(verificar.validar({ codigoRecuperacao: 'ABCDE FGHJK' })).toEqual({
      codigoRecuperacao: 'ABCDE FGHJK',
    });
  });

  it.each([
    ['os dois campos', { codigo: '123456', codigoRecuperacao: 'abcde-fghjk' }],
    ['nenhum campo', {}],
    ['código com 5 dígitos', { codigo: '12345' }],
    ['código com 7 dígitos', { codigo: '1234567' }],
    ['campo extra', { codigo: '123456', lembrar: true }],
    ['recuperação vazia', { codigoRecuperacao: '' }],
    ['recuperação com 21 caracteres', { codigoRecuperacao: 'a'.repeat(21) }],
    ['corpo nulo', null],
  ])('recusa %s com ErroValidacao', (_nome, corpo) => {
    expect(() => verificar.validar(corpo)).toThrow(ErroValidacao);
  });

  it('recuperação com 20 caracteres ainda passa no formato da entrada', () => {
    expect(verificar.validar({ codigoRecuperacao: 'a'.repeat(20) })).toEqual({
      codigoRecuperacao: 'a'.repeat(20),
    });
  });
});
