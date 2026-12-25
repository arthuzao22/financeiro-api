import { valorDoExcesso } from '../../../domain/aprovacoes/excesso-pedido.js';
import type { PedidoAberto } from '../../aprovacoes/services/abertura-de-excesso.service.js';

export interface SolicitacaoDeExcessoDto {
  readonly id: string;
  readonly parcelaId: string;
  readonly regra: { readonly id: string; readonly nome: string };
  readonly quantidadeDeNiveis: number;
  readonly previsto: string;
  readonly limite: string;
  readonly teto: string;
  readonly excesso: string;
  readonly abertaEm: string;
}

export interface PedidoDeExcessoDto {
  readonly nova: boolean;
  readonly solicitacao: SolicitacaoDeExcessoDto;
}

export class PedidoDeExcessoMapper {
  paraDto({ nova, solicitacao: { id, abertaEm, alcada, excesso } }: PedidoAberto): PedidoDeExcessoDto {
    if (alcada === null || excesso === null) throw new Error('Pedido de excesso sem alçada ou sem parcela.');
    const { regra, niveis } = alcada;
    const solicitacao = {
      id,
      parcelaId: excesso.parcela.id,
      regra: { id: regra.id, nome: regra.nome },
      quantidadeDeNiveis: niveis.length,
      previsto: excesso.previsto.paraDecimal(),
      limite: excesso.limite.paraDecimal(),
      teto: excesso.teto.paraDecimal(),
      excesso: valorDoExcesso(excesso).paraDecimal(),
      abertaEm: abertaEm.toISOString(),
    };
    return { nova, solicitacao };
  }
}
