import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';

/** Uma linha que já está no extrato da conta. As anuladas (D97) não entram: podem ser importadas de novo. */
export interface LinhaGravada {
  readonly data: DataDeNegocio;
  readonly valor: Dinheiro;
  readonly fitid: string | null;
  readonly impressaoDigital: string;
  readonly ocorrencia: number;
}
