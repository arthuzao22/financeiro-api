import { describe, expect, it } from 'vitest';
import { montarNiveis } from '../../../domain/aprovacoes/montar-niveis.js';
import type { SolicitacaoEmDecisao } from '../../../domain/aprovacoes/solicitacao-em-decisao.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { SolicitacaoDeAprovacaoSchema } from '../openapi/central-de-aprovacoes.respostas.js';
import {
  SolicitacaoDeAprovacaoMapper,
  type SolicitacaoVista,
} from '../mappers/solicitacao-de-aprovacao.mapper.js';
import { ABERTA_EM, montarMotorDeTeste, nivelDe } from './bancada-das-decisoes.js';

const id = (final: number): string => `019b0000-0000-7000-8000-00000000000${String(final)}`;
const [SOLICITACAO, REGRA, TITULO, PESSOA, ANA, CAIO] = [id(1), id(2), id(3), id(4), id(5), id(6)];
const NIVEIS = [nivelDe(1, 1, [ANA]), nivelDe(2, 1, [CAIO])];

function vista(emDecisao: Partial<SolicitacaoEmDecisao> = {}): SolicitacaoVista {
  return {
    solicitacao: {
      id: SOLICITACAO,
      versao: 2,
      status: 'pendente',
      motivo: 'alteracao',
      abertaEm: ABERTA_EM,
    },
    alcada: { regra: { id: REGRA, nome: 'Marketing' }, niveis: NIVEIS, nivelAtual: 1 },
    emDecisao: {
      status: 'pendente',
      nivelAtual: 1,
      niveis: montarNiveis(NIVEIS),
      decisoes: [],
      criadorId: CAIO,
      editoresSensiveisIds: [],
      ...emDecisao,
    },
    titulo: {
      id: TITULO,
      descricao: 'Campanha',
      status: 'aguardando_aprovacao',
      pessoa: { id: PESSOA, nome: 'Fornecedor' },
      valorTotal: Dinheiro.deTexto('9000.10'),
      primeiroVencimento: '2027-03-10',
    },
  };
}

describe('SolicitacaoDeAprovacaoMapper', () => {
  const mapper = new SolicitacaoDeAprovacaoMapper(montarMotorDeTeste());
  const ana = { usuarioId: ANA, papel: 'aprovador', pode: true } as const;

  it('mapeia campo a campo, como o contrato descreve', () => {
    const dto = mapper.paraDto(vista(), ana);
    expect(dto).toStrictEqual({
      id: SOLICITACAO,
      versao: 2,
      status: 'pendente',
      motivo: 'alteracao',
      regra: { id: REGRA, nome: 'Marketing' },
      nivelAtual: 1,
      quantidadeDeNiveis: 2,
      abertaEm: '2026-12-20T12:00:00.000Z',
      titulo: {
        id: TITULO,
        descricao: 'Campanha',
        status: 'aguardando_aprovacao',
        pessoa: { id: PESSOA, nome: 'Fornecedor' },
        valorTotal: '9000.10',
        primeiroVencimento: '2027-03-10',
      },
      acoesPermitidas: ['aprovar', 'rejeitar'],
    });
    expect(SolicitacaoDeAprovacaoSchema.parse(dto)).toEqual(dto);
  });

  it('o motivo do excesso na baixa sai como foi lido e cabe no contrato', () => {
    const base = vista();
    const excesso = { ...base, solicitacao: { ...base.solicitacao, motivo: 'excesso_na_baixa' as const } };
    const dto = mapper.paraDto(excesso, ana);
    expect(dto).toStrictEqual({ ...mapper.paraDto(base, ana), motivo: 'excesso_na_baixa' });
    expect(SolicitacaoDeAprovacaoSchema.parse(dto)).toEqual(dto);
  });

  it('sem titulos.aprovar, impedido ou encerrada: nenhuma ação', () => {
    expect(mapper.paraDto(vista(), { ...ana, pode: false }).acoesPermitidas).toEqual([]);
    expect(mapper.paraDto(vista({ editoresSensiveisIds: [ANA] }), ana).acoesPermitidas).toEqual([]);
    expect(mapper.paraDto(vista({ status: 'aprovada' }), ana).acoesPermitidas).toEqual([]);
  });
});
