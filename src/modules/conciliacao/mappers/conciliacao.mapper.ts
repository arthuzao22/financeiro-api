import {
  type AcaoDaConciliacao,
  maquinaDaConciliacao,
  type StatusDaConciliacao,
} from '../../../domain/conciliacao/conciliacao.maquina.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';

export interface ConciliacaoCriada {
  readonly id: string;
  readonly contaId: string;
  readonly linhaIds: readonly string[];
  readonly movimentacaoIds: readonly string[];
  readonly total: Dinheiro;
}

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

/** Só ids e o total: ver o que cada um é exige as permissões do extrato e do livro. */
export class ConciliacaoMapper {
  recemCriada({ total, ...ids }: ConciliacaoCriada, ator: Ator): ConciliacaoDto {
    return {
      ...ids,
      status: STATUS_INICIAL,
      versao: VERSAO_INICIAL,
      total: total.paraDecimal(),
      acoesPermitidas: maquinaDaConciliacao.acoesPermitidas({
        estado: STATUS_INICIAL,
        contexto: null,
        ator,
        origem: 'painel',
      }),
    };
  }
}
