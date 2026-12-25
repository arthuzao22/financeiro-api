import { describe, expect, it } from 'vitest';
import { Competencia } from '../../../domain/valores/competencia.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Percentual } from '../../../domain/valores/percentual.js';
import type { DadosDaParcela, DadosDoTitulo } from '../repositories/titulos.repository.js';
import { retratoDaCriacao, retratoDaEdicao } from '../services/retratos-do-titulo.js';

const CAT = '019b0000-0000-7000-8000-000000000101';

function parcela(id: string, numero: number, centavos: bigint): DadosDaParcela {
  return {
    id,
    numero,
    valor: Dinheiro.deCentavos(centavos),
    valorBaixado: Dinheiro.zero(),
    vencimento: DataDeNegocio.deTexto('2027-01-10'),
    dataProgramada: null,
    contaPrevistaId: null,
    status: 'aberta',
    multa: Percentual.deTexto('0'),
    jurosAoMes: Percentual.deTexto('0'),
    desconto: Dinheiro.zero(),
    descontoAte: null,
    excesso: { tetoAprovado: null, pendente: null },
    versao: 1,
  };
}

const ANTES: DadosDoTitulo = {
  id: '019b0000-0000-7000-8000-000000000001',
  tipo: 'pagar',
  status: 'aberto',
  pessoa: { id: '019b0000-0000-7000-8000-000000000301', nome: 'Fornecedor' },
  descricao: 'Aluguel',
  documentoNumero: null,
  linhaDigitavel: null,
  competencia: Competencia.deTexto('2026-12'),
  valorTotal: Dinheiro.deCentavos(10000n),
  criadoPor: '019b0000-0000-7000-8000-000000000401',
  aprovadoEm: null,
  dadosDePagamentoMudaram: false,
  canceladoMotivo: null,
  criadoEm: new Date('2026-12-18T12:00:00Z'),
  versao: 2,
  parcelas: [parcela('019b0000-0000-7000-8000-00000000000a', 1, 10000n)],
  baixas: [],
  rateio: [
    {
      categoriaId: CAT,
      centroDeCustoId: null,
      valor: Dinheiro.deCentavos(10000n),
      percentual: null,
      natureza: 'despesa',
    },
  ],
  anexos: [],
  notaFiscal: null,
  aprovacao: null,
};

const SEM_ALCADA = { camposSensiveis: [], justificativa: null, alcada: null } as const;

describe('retratoDaCriacao: alcada (RN-18)', () => {
  it('ausente quando as regras não foram consultadas; senão, como foi resolvida', () => {
    const comum = { confirmouDuplicidade: false };
    expect(retratoDaCriacao(ANTES, { ...comum, alcada: null })).not.toHaveProperty('alcada');
    const consultada = retratoDaCriacao(ANTES, { ...comum, alcada: 'modulo_desligado' });
    expect(consultada).toMatchObject({ alcada: 'modulo_desligado' });
  });
});

describe('retratoDaEdicao (D54: auditoria titulo.editar)', () => {
  it('só a descrição: antes/depois só com ela e a versão', () => {
    const depois = { ...ANTES, descricao: 'Aluguel de janeiro', versao: 3 };
    const retrato = retratoDaEdicao({
      antes: ANTES,
      depois,
      parcelasCanceladas: [],
      confirmouDuplicidade: false,
      ...SEM_ALCADA,
    });
    expect(retrato).toEqual({
      antes: { descricao: 'Aluguel', versao: 2 },
      depois: {
        descricao: 'Aluguel de janeiro',
        versao: 3,
        parcelasCanceladas: [],
        confirmouDuplicidade: false,
      },
    });
  });

  it('parcelas e total: a lista completa das não canceladas e os ids que saíram', () => {
    const cancelada = {
      ...parcela('019b0000-0000-7000-8000-00000000000a', 1, 10000n),
      status: 'cancelada' as const,
    };
    const depois: DadosDoTitulo = {
      ...ANTES,
      versao: 3,
      valorTotal: Dinheiro.deCentavos(5000n),
      parcelas: [cancelada, parcela('019b0000-0000-7000-8000-00000000000b', 1, 5000n)],
      rateio: [
        {
          categoriaId: CAT,
          centroDeCustoId: null,
          valor: Dinheiro.deCentavos(5000n),
          percentual: null,
          natureza: 'despesa',
        },
      ],
    };
    const retrato = retratoDaEdicao({
      antes: ANTES,
      depois,
      parcelasCanceladas: ['019b0000-0000-7000-8000-00000000000a'],
      confirmouDuplicidade: true,
      ...SEM_ALCADA,
    });
    expect(Object.keys(retrato.antes)).toEqual(['valorTotal', 'parcelas', 'rateio', 'versao']);
    expect(retrato.depois).toMatchObject({
      valorTotal: '50.00',
      parcelas: [{ id: '019b0000-0000-7000-8000-00000000000b', numero: 1, valor: '50.00' }],
      rateio: { modo: 'valor', linhas: [{ categoriaId: CAT, natureza: 'despesa', valor: '50.00' }] },
      parcelasCanceladas: ['019b0000-0000-7000-8000-00000000000a'],
      confirmouDuplicidade: true,
    });
  });
});
