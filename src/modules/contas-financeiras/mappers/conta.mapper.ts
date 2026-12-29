import type { TipoDeContaFinanceira } from '../../../domain/contas-financeiras/tipo-de-conta-financeira.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { DadosDaConta } from '../repositories/contas.repository.js';

/** Ações que o painel mostra para a conta. */
export const ACOES_DA_CONTA = ['alterar', 'desativar', 'ativar'] as const;
export type AcaoDaConta = (typeof ACOES_DA_CONTA)[number];

/** Permissão das escritas (`docs/02` §6.1). */
const PERMISSAO_DE_GERENCIAR = 'cadastros.gerenciar';

/** Uma conta financeira no painel. Dinheiro como string decimal com sinal; data `AAAA-MM-DD`. */
export interface ContaFinanceiraDto {
  readonly id: string;
  readonly tipo: TipoDeContaFinanceira;
  readonly nome: string;
  readonly bancoCodigo: string | null;
  readonly agencia: string | null;
  readonly conta: string | null;
  readonly saldoInicial: string;
  readonly dataSaldoInicial: string;
  readonly saldoAtual: string;
  /** Com uso (movimentação ou linha de extrato não desfeita), tipo, saldo inicial e data de corte não mudam. */
  readonly emUso: boolean;
  readonly ativo: boolean;
  readonly versao: number;
  readonly criadoEm: string;
  /** Vazia sem `cadastros.gerenciar`. */
  readonly acoesPermitidas: readonly AcaoDaConta[];
}

/** Ativa com saldo zero pode desativar (D48 e); inativa pode ativar; editar sempre. */
function acoesDe(dados: DadosDaConta, ator: Ator): readonly AcaoDaConta[] {
  if (!ator.pode(PERMISSAO_DE_GERENCIAR)) return [];
  if (!dados.ativo) return ['alterar', 'ativar'];
  return dados.saldoAtual.ehZero() ? ['alterar', 'desativar'] : ['alterar'];
}

/** Campo a campo, nunca a linha do banco. */
export class ContaMapper {
  paraDto(dados: DadosDaConta, ator: Ator, emUso: boolean): ContaFinanceiraDto {
    const { campos } = dados;
    return {
      id: dados.id,
      tipo: campos.tipo,
      nome: campos.nome,
      bancoCodigo: campos.bancoCodigo,
      agencia: campos.agencia,
      conta: campos.conta,
      saldoInicial: campos.saldoInicial.paraDecimal(),
      dataSaldoInicial: campos.dataSaldoInicial.paraTexto(),
      saldoAtual: dados.saldoAtual.paraDecimal(),
      emUso,
      ativo: dados.ativo,
      versao: dados.versao,
      criadoEm: dados.criadoEm.toISOString(),
      acoesPermitidas: acoesDe(dados, ator),
    };
  }
}
