import { valorDoExcesso } from '../../../domain/aprovacoes/excesso-pedido.js';
import type { ExcessoLido } from '../repositories/excesso-lido.js';

/** O pedido de excesso de multa e juros no painel (D74 f). Dinheiro como string decimal. */
export interface ExcessoDto {
  readonly parcela: {
    readonly id: string;
    readonly numero: number;
    readonly vencimento: string;
    readonly valor: string;
  };
  readonly previsto: string;
  readonly limite: string;
  readonly teto: string;
  readonly excesso: string;
  readonly tetoDerrubadoEm: string | null;
}

/** Campo a campo; quem pediu não sai. `null` na solicitação do título. */
export function excessoDto(excesso: ExcessoLido | null): ExcessoDto | null {
  if (excesso === null) return null;
  const { parcela, previsto, limite, teto, tetoDerrubadoEm } = excesso;
  return {
    parcela: {
      id: parcela.id,
      numero: parcela.numero,
      vencimento: parcela.vencimento,
      valor: parcela.valor.paraDecimal(),
    },
    previsto: previsto.paraDecimal(),
    limite: limite.paraDecimal(),
    teto: teto.paraDecimal(),
    excesso: valorDoExcesso(excesso).paraDecimal(),
    tetoDerrubadoEm,
  };
}
