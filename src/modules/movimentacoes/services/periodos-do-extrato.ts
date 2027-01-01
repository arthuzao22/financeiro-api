import type { Tx } from '../../../infra/db/banco.js';

/** Da primeira à última linha não anulada da conta, conciliadas inclusive. Datas `AAAA-MM-DD`. */
export interface PeriodoDoExtrato {
  readonly contaId: string;
  readonly inicio: string;
  readonly fim: string;
}

/** Porta: até onde o extrato de cada conta foi importado. A conta sem linha não vem. */
export interface PeriodosDoExtrato {
  porConta(tx: Tx, organizacaoId: string): Promise<PeriodoDoExtrato[]>;
}
