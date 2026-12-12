import { describe, expect, it } from 'vitest';
import { ErroConflito } from '../../../shared/errors/index.js';
import { assinaturaDoErro, ehErroDeBanco, resumoDoErro } from '../assinatura-do-erro.js';

/** Erro com `code`, como os do driver `pg` e do Prisma. */
class ErroComCodigo extends Error {
  constructor(
    override readonly name: string,
    readonly code: unknown,
  ) {
    super('valor da consulta: 123.456.789-09');
  }
}

describe('assinaturaDoErro', () => {
  it.each([
    ['Error simples', new Error('segredo'), { nome: 'Error', codigo: null }],
    ['TypeError', new TypeError('segredo'), { nome: 'TypeError', codigo: null }],
    [
      'AppError usa o código da aplicação',
      new ErroConflito('estado_alterado'),
      { nome: 'ErroConflito', codigo: 'estado_alterado' },
    ],
    [
      'erro do pg com SQLSTATE',
      new ErroComCodigo('DatabaseError', '23505'),
      { nome: 'DatabaseError', codigo: '23505' },
    ],
    ['code que não é texto é ignorado', new ErroComCodigo('Error', 42), { nome: 'Error', codigo: null }],
    ['objeto solto com code', { code: 'P2002' }, { nome: 'ErroDesconhecido', codigo: 'P2002' }],
    ['texto', 'falhou', { nome: 'ErroDesconhecido', codigo: null }],
    ['null', null, { nome: 'ErroDesconhecido', codigo: null }],
    ['undefined', undefined, { nome: 'ErroDesconhecido', codigo: null }],
  ])('%s', (_caso, erro, esperado) => {
    expect(assinaturaDoErro(erro)).toEqual(esperado);
  });

  it('nunca inclui a mensagem', () => {
    expect(JSON.stringify(assinaturaDoErro(new ErroComCodigo('DatabaseError', '23505')))).not.toContain(
      '123.456',
    );
  });
});

describe('resumoDoErro', () => {
  it('Nome sem código e Nome:codigo com código', () => {
    expect(resumoDoErro(new Error('x'), 300)).toBe('Error');
    expect(resumoDoErro(new ErroComCodigo('DatabaseError', '23505'), 300)).toBe('DatabaseError:23505');
    expect(resumoDoErro('x', 300)).toBe('ErroDesconhecido');
  });

  it('corta no limite', () => {
    expect(resumoDoErro(new ErroComCodigo('DatabaseError', '23505'), 8)).toBe('Database');
  });
});

describe('ehErroDeBanco', () => {
  it.each([
    ['PrismaClientKnownRequestError', new ErroComCodigo('PrismaClientKnownRequestError', 'P2002'), true],
    [
      'PrismaClientUnknownRequestError sem código',
      new ErroComCodigo('PrismaClientUnknownRequestError', undefined),
      true,
    ],
    ['DriverAdapterError', new ErroComCodigo('DriverAdapterError', undefined), true],
    ['DatabaseError do pg', new ErroComCodigo('DatabaseError', undefined), true],
    ['Error com SQLSTATE', new ErroComCodigo('Error', '40001'), true],
    ['Error com código Prisma', new ErroComCodigo('Error', 'P1001'), true],
    ['Error comum', new Error('x'), false],
    ['Error com código fora do formato', new ErroComCodigo('Error', 'ECONNREFUSED'), false],
    ['AppError com código de 5 letras maiúsculas', new ErroConflito('ABCDE'), false],
    ['texto', 'DatabaseError', false],
  ])('%s → %s', (_caso, erro, esperado) => {
    expect(ehErroDeBanco(erro)).toBe(esperado);
  });
});
