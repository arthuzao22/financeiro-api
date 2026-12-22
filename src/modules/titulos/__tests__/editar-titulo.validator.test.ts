import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { CriarTituloValidator } from '../validators/criar-titulo.validator.js';
import { EditarTituloValidator } from '../validators/editar-titulo.validator.js';

const validador = new EditarTituloValidator();
const ID_1 = '019b0000-0000-7000-8000-000000000001';
const ID_2 = '019b0000-0000-7000-8000-000000000002';
const LINHA = '1'.repeat(47);

const DetalhesDaValidacao = z.object({ campos: z.array(z.object({ caminho: z.string() })) });

function caminhosDe(acao: () => unknown): string[] {
  try {
    acao();
  } catch (erro) {
    if (erro instanceof ErroValidacao) {
      return DetalhesDaValidacao.parse(erro.detalhes).campos.map((campo) => campo.caminho);
    }
    throw erro;
  }
  return [];
}

const caminhos = (corpo: unknown): string[] => caminhosDe(() => validador.validar(corpo));

const manual = (...parcelas: Record<string, unknown>[]): Record<string, unknown> => ({
  modo: 'manual',
  parcelas: parcelas.map((parcela) => ({ valor: '10.00', vencimento: '2027-01-15', ...parcela })),
});

describe('EditarTituloValidator (D54 a)', () => {
  it('só a descrição: ausentes ficam undefined (não mudam), confirmarDuplicidade false', () => {
    const entrada = validador.validar({ versao: 3, descricao: 'Outra' });
    expect(entrada).toEqual({ versao: 3, descricao: 'Outra', confirmarDuplicidade: false });
  });

  it('null tira documento, linha, conta e encargos', () => {
    const entrada = validador.validar({
      versao: 1,
      documentoNumero: null,
      linhaDigitavel: null,
      contaPrevistaId: null,
      encargos: null,
    });
    expect([
      entrada.documentoNumero,
      entrada.linhaDigitavel,
      entrada.contaPrevistaId,
      entrada.encargos,
    ]).toEqual([null, null, null, null]);
  });

  it.each([
    ['só a versao', { versao: 1 }],
    ['versao + confirmarDuplicidade', { versao: 1, confirmarDuplicidade: true }],
    [
      'versao + justificativa e confirmação',
      { versao: 1, confirmarDuplicidade: true, justificativa: 'x'.repeat(12) },
    ],
  ])('400 sem campo editável: %s', (_nome, corpo) => {
    expect(caminhos(corpo)).toContain('');
  });

  it('400 sem versao; tipo e status não são do PATCH (.strict)', () => {
    expect(caminhos({ descricao: 'X' })).toContain('versao');
    expect(caminhos({ versao: 1, tipo: 'receber' })).toContain('');
    expect(caminhos({ versao: 1, descricao: 'X', status: 'aberto', valorTotal: '1.00' })).toEqual(['']);
  });

  it('400 id repetido no parcelamento manual, no caminho da repetida', () => {
    const corpo = { versao: 1, parcelamento: manual({ id: ID_1 }, { id: ID_2 }, { id: ID_1 }) };
    expect(caminhos(corpo)).toEqual(['parcelamento.parcelas.2.id']);
  });

  it('id e parcela sem id convivem', () => {
    const entrada = validador.validar({ versao: 1, parcelamento: manual({ id: ID_1 }, {}) });
    expect(entrada.parcelamento?.modo).toBe('manual');
  });

  it('a criação continua recusando id na parcela (400)', () => {
    const criar = new CriarTituloValidator();
    const corpo = {
      tipo: 'pagar',
      pessoaId: ID_1,
      descricao: 'X',
      competencia: '2026-12',
      parcelamento: manual({ id: ID_1 }),
      rateio: { modo: 'valor', linhas: [{ categoriaId: ID_2, valor: '10.00' }] },
    };
    expect(caminhosDe(() => criar.validar(corpo))).not.toEqual([]);
  });

  it('D52 a: linha não nula com parcelamento de 2 parcelas → 400 em linhaDigitavel', () => {
    expect(caminhos({ versao: 1, linhaDigitavel: LINHA, parcelamento: manual({}, {}) })).toEqual([
      'linhaDigitavel',
    ]);
    expect(caminhos({ versao: 1, linhaDigitavel: LINHA, parcelamento: manual({}) })).toEqual([]);
    expect(caminhos({ versao: 1, linhaDigitavel: null, parcelamento: manual({}, {}) })).toEqual([]);
  });

  it('RN-17: justificativa sem confirmarDuplicidade é aceita (E29) e não vira confirmação; 501 → 400', () => {
    const entrada = validador.validar({ versao: 1, descricao: 'X', justificativa: 'x'.repeat(12) });
    expect([entrada.justificativa, entrada.confirmarDuplicidade]).toEqual(['x'.repeat(12), false]);
    expect(caminhos({ versao: 1, descricao: 'X', justificativa: 'x'.repeat(501) })).toEqual([
      'justificativa',
    ]);
  });

  it('linha vazia → 400', () => {
    expect(caminhos({ versao: 1, linhaDigitavel: '  ' })).toEqual(['linhaDigitavel']);
  });
});
