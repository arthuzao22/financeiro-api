import {
  type AcaoDaConciliacao,
  maquinaDaConciliacao,
  type StatusDaConciliacao,
} from '../../../domain/conciliacao/conciliacao.maquina.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { ConciliacaoGravada } from '../repositories/conciliacoes.repository.js';

export type ConciliacaoCriada = Omit<ConciliacaoGravada, 'status' | 'versao'>;

export interface ConciliacaoDto {
  readonly id: string;
  readonly contaId: string;
  readonly status: StatusDaConciliacao;
  readonly versao: number;
  readonly linhaIds: readonly string[];
  readonly movimentacaoIds: readonly string[];
  readonly total: string;
  readonly acoesPermitidas: readonly AcaoDaConciliacao[];
}

/** Como o banco a faz nascer. */
const STATUS_INICIAL = 'ativa';
const VERSAO_INICIAL = 1;

export const acoesDaConciliacao = (estado: StatusDaConciliacao, ator: Ator): AcaoDaConciliacao[] =>
  maquinaDaConciliacao.acoesPermitidas({ estado, contexto: null, ator, origem: 'painel' });

/** Só ids e o total: ver o que cada um é exige as permissões do extrato e do livro. */
export class ConciliacaoMapper {
  recemCriada(criada: ConciliacaoCriada, ator: Ator): ConciliacaoDto {
    return this.paraDto({ ...criada, status: STATUS_INICIAL, versao: VERSAO_INICIAL }, ator);
  }

  paraDto(conciliacao: ConciliacaoGravada, ator: Ator): ConciliacaoDto {
    const { id, contaId, status, versao, linhaIds, movimentacaoIds, total } = conciliacao;
    return {
      id,
      contaId,
      status,
      versao,
      linhaIds,
      movimentacaoIds,
      total: total.paraDecimal(),
      acoesPermitidas: acoesDaConciliacao(status, ator),
    };
  }
}
