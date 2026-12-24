import type { MotorDeAprovacao } from '../../../domain/aprovacoes/motor-de-aprovacao.js';
import type { Aprovador } from '../../../domain/aprovacoes/nivel.js';
import type { StatusDaSolicitacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import type { SolicitacaoEmDecisao } from '../../../domain/aprovacoes/solicitacao-em-decisao.js';
import type { StatusDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type {
  AlcadaDaSolicitacao,
  MotivoDaSolicitacao,
  SolicitacaoLida,
} from '../repositories/solicitacoes.repository.js';
import type { ResumoDoTituloEmAprovacao } from '../repositories/titulo-em-aprovacao.repository.js';
import { excessoDto, type ExcessoDto } from './excesso.mapper.js';

export const ACOES_DA_SOLICITACAO_NO_PAINEL = ['aprovar', 'rejeitar'] as const;
export type AcaoDaSolicitacaoNoPainel = (typeof ACOES_DA_SOLICITACAO_NO_PAINEL)[number];

/** A solicitação com o que o motor precisa para dizer o que o leitor pode fazer. */
export interface SolicitacaoVista {
  readonly solicitacao: Pick<SolicitacaoLida, 'id' | 'versao' | 'status' | 'motivo' | 'abertaEm' | 'excesso'>;
  readonly alcada: AlcadaDaSolicitacao;
  readonly emDecisao: SolicitacaoEmDecisao;
  readonly titulo: ResumoDoTituloEmAprovacao;
}

/** Quem lê; `pode` = `titulos.aprovar` agora. */
export interface LeitorDaSolicitacao extends Aprovador {
  readonly pode: boolean;
}

/** Uma solicitação de aprovação no painel. Dinheiro como string decimal. */
export interface SolicitacaoDeAprovacaoDto {
  readonly id: string;
  readonly versao: number;
  readonly status: StatusDaSolicitacao;
  readonly motivo: MotivoDaSolicitacao;
  readonly regra: { readonly id: string; readonly nome: string };
  readonly nivelAtual: number;
  readonly quantidadeDeNiveis: number;
  readonly abertaEm: string;
  readonly titulo: {
    readonly id: string;
    readonly descricao: string;
    readonly status: StatusDoTitulo;
    readonly pessoa: { readonly id: string; readonly nome: string };
    readonly valorTotal: string;
    readonly primeiroVencimento: string;
  };
  /** `null` na aprovação do título. */
  readonly excesso: ExcessoDto | null;
  readonly acoesPermitidas: readonly AcaoDaSolicitacaoNoPainel[];
}

/** As duas ou nenhuma: aprovar e rejeitar têm as mesmas condições. */
export function acoesNaSolicitacao(
  motor: MotorDeAprovacao,
  emDecisao: SolicitacaoEmDecisao,
  leitor: LeitorDaSolicitacao,
): readonly AcaoDaSolicitacaoNoPainel[] {
  return leitor.pode && motor.podeDecidir(emDecisao, leitor) ? ACOES_DA_SOLICITACAO_NO_PAINEL : [];
}

function tituloDto(titulo: ResumoDoTituloEmAprovacao): SolicitacaoDeAprovacaoDto['titulo'] {
  return {
    id: titulo.id,
    descricao: titulo.descricao,
    status: titulo.status,
    pessoa: { id: titulo.pessoa.id, nome: titulo.pessoa.nome },
    valorTotal: titulo.valorTotal.paraDecimal(),
    primeiroVencimento: titulo.primeiroVencimento,
  };
}

/** Campo a campo, nunca a linha do banco. A regra é a do retrato, como era ao abrir (D62 c). */
export class SolicitacaoDeAprovacaoMapper {
  constructor(private readonly motor: MotorDeAprovacao) {}

  paraDto(vista: SolicitacaoVista, leitor: LeitorDaSolicitacao): SolicitacaoDeAprovacaoDto {
    const { solicitacao, alcada } = vista;
    return {
      id: solicitacao.id,
      versao: solicitacao.versao,
      status: solicitacao.status,
      motivo: solicitacao.motivo,
      regra: { id: alcada.regra.id, nome: alcada.regra.nome },
      nivelAtual: alcada.nivelAtual,
      quantidadeDeNiveis: alcada.niveis.length,
      abertaEm: solicitacao.abertaEm.toISOString(),
      titulo: tituloDto(vista.titulo),
      excesso: excessoDto(solicitacao.excesso),
      acoesPermitidas: acoesNaSolicitacao(this.motor, vista.emDecisao, leitor),
    };
  }
}
