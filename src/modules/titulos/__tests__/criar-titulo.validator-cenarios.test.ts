// S4.3 · cenários de formato (400) do parecer do finance-analyst que o validator ainda não cobria:
// P6 (quantidade 0), P20 (dinheiro negativo ou com 3 casas na parcela manual), R10 (percentual com
// 5 casas), E7 (percentual de encargo fora do formato) e C1 (competência devolvida como veio).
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
  descricao: 'Aluguel',
  competencia: '2027-03',
  parcelamento: {
    modo: 'partes_iguais',
    valorTotal: '100.00',
    quantidade: 1,
    primeiroVencimento: '2027-03-10',
    intervalo: { unidade: 'meses', quantidade: 1 },
  },
  rateio: { modo: 'valor', linhas: [{ categoriaId: CATEGORIA, valor: '100.00' }] },
};

const Detalhes = z.object({ campos: z.array(z.object({ caminho: z.string() })) });

function caminhos(corpo: unknown): string[] {
  try {
    validador.validar(corpo);
  } catch (erro) {
    if (erro instanceof ErroValidacao) return Detalhes.parse(erro.detalhes).campos.map((c) => c.caminho);
    throw erro;
  }
  return [];
}

const manual = (valor: string): unknown => ({
  modo: 'manual',
  parcelas: [{ valor, vencimento: '2027-03-10' }],
});

describe('CriarTituloValidator: cenários de formato do parecer (S4.3)', () => {
  it('P6: quantidade 0 → 400 em parcelamento.quantidade; intervalo 0 → 400', () => {
    expect(caminhos({ ...BASE, parcelamento: { ...BASE.parcelamento, quantidade: 0 } })).toEqual([
      'parcelamento.quantidade',
    ]);
    const intervalo = { unidade: 'dias', quantidade: 0 };
    expect(caminhos({ ...BASE, parcelamento: { ...BASE.parcelamento, intervalo } })).toEqual([
      'parcelamento.intervalo.quantidade',
    ]);
  });

  it('RN-06 P20: parcela manual "-1.00" ou "1.001" → 400 no valor da parcela', () => {
    expect(caminhos({ ...BASE, parcelamento: manual('-1.00') })).toEqual(['parcelamento.parcelas.0.valor']);
    expect(caminhos({ ...BASE, parcelamento: manual('1.001') })).toEqual(['parcelamento.parcelas.0.valor']);
  });

  it('RN-06 R10: percentual com 5 casas → 400 no percentual da linha', () => {
    const rateio = { modo: 'percentual', linhas: [{ categoriaId: CATEGORIA, percentual: '99.99999' }] };
    expect(caminhos({ ...BASE, rateio })).toEqual(['rateio.linhas.0.percentual']);
  });

  it('rateio por valor com campo percentual (de outro modo) → 400', () => {
    const rateio = {
      modo: 'valor',
      linhas: [{ categoriaId: CATEGORIA, valor: '100.00', percentual: '100' }],
    };
    expect(caminhos({ ...BASE, rateio }).length).toBeGreaterThan(0);
  });

  it('E7: multa negativa ou com 5 casas → 400; 100.0001 passa no formato (422 é do domínio)', () => {
    expect(caminhos({ ...BASE, encargos: { multa: '-1', jurosAoMes: '0' } })).toEqual(['encargos.multa']);
    expect(caminhos({ ...BASE, encargos: { multa: '1.00001', jurosAoMes: '0' } })).toEqual([
      'encargos.multa',
    ]);
    expect(caminhos({ ...BASE, encargos: { multa: '100.0001', jurosAoMes: '0' } })).toEqual([]);
  });

  it('C1/C2: competência "2027-03" aceita; "2027-13" e "2027-3" → 400', () => {
    expect(validador.validar(BASE).competencia.paraTexto()).toBe('2027-03');
    expect(caminhos({ ...BASE, competencia: '2027-13' })).toEqual(['competencia']);
    expect(caminhos({ ...BASE, competencia: '2027-3' })).toEqual(['competencia']);
  });

  it('D15: confirmarDuplicidade não booleano → 400', () => {
    expect(caminhos({ ...BASE, confirmarDuplicidade: 'true', justificativa: 'Nota fiscal 2' })).toContain(
      'confirmarDuplicidade',
    );
  });
});
