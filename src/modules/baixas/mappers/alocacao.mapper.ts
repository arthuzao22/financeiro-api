import type { Alocacao } from '../../../domain/baixas/baixa.js';

/** Como o valor pago se dividiu na parcela. */
export interface AlocacaoDto {
  readonly principal: string;
  readonly multa: string;
  readonly juros: string;
  readonly desconto: string;
}

export function alocacaoParaDto({ principal, multa, juros, desconto }: Alocacao): AlocacaoDto {
  return {
    principal: principal.paraDecimal(),
    multa: multa.paraDecimal(),
    juros: juros.paraDecimal(),
    desconto: desconto.paraDecimal(),
  };
}
