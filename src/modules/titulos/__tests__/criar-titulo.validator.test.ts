import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { CriarTituloValidator } from '../validators/criar-titulo.validator.js';

const validador = new CriarTituloValidator();

const UUID = '019b0000-0000-7000-8000-000000000001';
const CATEGORIA = '019b0000-0000-7000-8000-000000000002';

const BASE = {
  tipo: 'pagar',
  pessoaId: UUID,
  descricao: 'Aluguel de dezembro',
  competencia: '2026-12',
  parcelamento: {
    modo: 'partes_iguais',
    valorTotal: '1500.00',
    quantidade: 1,
    primeiroVencimento: '2027-01-15',
    intervalo: { unidade: 'meses', quantidade: 1 },
  },
  rateio: { modo: 'valor', linhas: [{ categoriaId: CATEGORIA, valor: '1500.00' }] },
};

const DetalhesDaValidacao = z.object({ campos: z.array(z.object({ caminho: z.string() })) });

function caminhos(corpo: unknown): string[] {
  try {
    validador.validar(corpo);
  } catch (erro) {
    if (erro instanceof ErroValidacao) {
      return DetalhesDaValidacao.parse(erro.detalhes).campos.map((campo) => campo.caminho);
    }
    throw erro;
  }
  return [];
}

const parcelasManuais = (quantidade: number): unknown => ({
  modo: 'manual',
  parcelas: Array.from({ length: quantidade }, () => ({ valor: '1.00', vencimento: '2027-01-15' })),
});

const linhasDeRateio = (quantidade: number): unknown => ({
  modo: 'percentual',
  linhas: Array.from({ length: quantidade }, () => ({ categoriaId: CATEGORIA, percentual: '1' })),
});

describe('CriarTituloValidator (S4.3, D52)', () => {
  it('mínimo válido: padrões nulos, sem confirmação; dinheiro e datas viram value objects', () => {
    const entrada = validador.validar(BASE);
    expect(entrada).toMatchObject({
      documentoNumero: null,
      linhaDigitavel: null,
      contaPrevistaId: null,
      encargos: null,
      confirmarDuplicidade: false,
    });
    expect(entrada.competencia.paraTexto()).toBe('2026-12');
    expect(entrada.parcelamento.modo === 'partes_iguais' && entrada.parcelamento.valorTotal.centavos).toBe(
      150000n,
    );
    expect(entrada.rateio.linhas[0]?.centroDeCustoId).toBeNull();
  });

  it('campo desconhecido → 400 (no corpo e nas partes)', () => {
    expect(caminhos({ ...BASE, status: 'aberto' })).toEqual(['']);
    expect(caminhos({ ...BASE, rateio: { ...BASE.rateio, extra: 1 } })).toEqual(['rateio']);
  });

  it('modo desconhecido ou campos de outro modo → 400', () => {
    expect(caminhos({ ...BASE, parcelamento: { modo: 'outro' } })).toEqual(['parcelamento.modo']);
    expect(
      caminhos({ ...BASE, parcelamento: { ...BASE.parcelamento, modo: 'manual' } }).length,
    ).toBeGreaterThan(0);
  });

  it('D52 a: linha digitável com mais de uma parcela → 400 em linhaDigitavel', () => {
    const parcelamento = { ...BASE.parcelamento, quantidade: 2 };
    expect(caminhos({ ...BASE, parcelamento, linhaDigitavel: '0'.repeat(47) })).toEqual(['linhaDigitavel']);
    expect(caminhos({ ...BASE, parcelamento: parcelasManuais(2), linhaDigitavel: '1' })).toEqual([
      'linhaDigitavel',
    ]);
    expect(caminhos({ ...BASE, linhaDigitavel: '0'.repeat(47) })).toEqual([]);
  });

  it('linha digitável vazia ou só espaços → 400; acima de 64 → 400', () => {
    expect(caminhos({ ...BASE, linhaDigitavel: '' })).toEqual(['linhaDigitavel']);
    expect(caminhos({ ...BASE, linhaDigitavel: '   ' })).toEqual(['linhaDigitavel']);
    expect(caminhos({ ...BASE, linhaDigitavel: '1'.repeat(65) })).toEqual(['linhaDigitavel']);
  });

  it('parcelas manuais de 1 a 360 e quantidade de 1 a 360', () => {
    expect(caminhos({ ...BASE, parcelamento: parcelasManuais(360) })).toEqual([]);
    expect(caminhos({ ...BASE, parcelamento: parcelasManuais(361) })).toEqual(['parcelamento.parcelas']);
    expect(caminhos({ ...BASE, parcelamento: parcelasManuais(0) })).toEqual(['parcelamento.parcelas']);
    expect(caminhos({ ...BASE, parcelamento: { ...BASE.parcelamento, quantidade: 361 } })).toEqual([
      'parcelamento.quantidade',
    ]);
  });

  it('rateio de 1 a 100 linhas (S4.1 a)', () => {
    expect(caminhos({ ...BASE, rateio: linhasDeRateio(100) })).toEqual([]);
    expect(caminhos({ ...BASE, rateio: linhasDeRateio(101) })).toEqual(['rateio.linhas']);
    expect(caminhos({ ...BASE, rateio: linhasDeRateio(0) })).toEqual(['rateio.linhas']);
  });

  it('RN-06: dinheiro como number ou com 3 casas → 400', () => {
    const parcelamento = { ...BASE.parcelamento, valorTotal: 1500 };
    expect(caminhos({ ...BASE, parcelamento })).toEqual(['parcelamento.valorTotal']);
    const comTresCasas = { ...BASE.parcelamento, valorTotal: '1.001' };
    expect(caminhos({ ...BASE, parcelamento: comTresCasas })).toEqual(['parcelamento.valorTotal']);
  });

  it('competência e datas inválidas → 400', () => {
    expect(caminhos({ ...BASE, competencia: '2026-13' })).toEqual(['competencia']);
    const parcelamento = { ...BASE.parcelamento, primeiroVencimento: '2027-02-30' };
    expect(caminhos({ ...BASE, parcelamento })).toEqual(['parcelamento.primeiroVencimento']);
  });

  it('D52 h: justificativa sem confirmarDuplicidade: true → 400; com ela, aparada', () => {
    expect(caminhos({ ...BASE, justificativa: 'Nota fiscal diferente' })).toEqual(['justificativa']);
    expect(caminhos({ ...BASE, confirmarDuplicidade: false, justificativa: 'x' })).toEqual(['justificativa']);
    const entrada = validador.validar({
      ...BASE,
      confirmarDuplicidade: true,
      justificativa: '  Nota fiscal 2  ',
    });
    expect(entrada.justificativa).toBe('Nota fiscal 2');
  });

  it('justificativa acima de 500 → 400; confirmar sem justificativa passa (422 é do service)', () => {
    const longa = 'x'.repeat(501);
    expect(caminhos({ ...BASE, confirmarDuplicidade: true, justificativa: longa })).toEqual([
      'justificativa',
    ]);
    expect(caminhos({ ...BASE, confirmarDuplicidade: true })).toEqual([]);
  });

  it('encargos: campos desconhecidos → 400; desconto e data viram value objects', () => {
    const encargos = { multa: '2', jurosAoMes: '1', desconto: '10.00', descontoAte: '2027-01-10' };
    const entrada = validador.validar({ ...BASE, encargos });
    expect(entrada.encargos?.desconto?.centavos).toBe(1000n);
    expect(entrada.encargos?.descontoAte?.paraTexto()).toBe('2027-01-10');
    expect(caminhos({ ...BASE, encargos: { ...encargos, carencia: 1 } })).toEqual(['encargos']);
  });
});
