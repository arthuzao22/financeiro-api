import type { TipoDeContaFinanceira } from '../../../domain/contas-financeiras/tipo-de-conta-financeira.js';
import { somarValores } from '../../../domain/valores/somar-valores.js';
import type { SaldoDaConta } from '../repositories/saldos.repository.js';

/** `GET /contas/saldos` (D85 i, j). */
export interface SaldosDto {
  readonly contas: readonly {
    readonly id: string;
    readonly nome: string;
    readonly tipo: TipoDeContaFinanceira;
    readonly ativo: boolean;
    readonly saldoAtual: string;
  }[];
  readonly total: string;
}

export class SaldosMapper {
  /** O total soma todas: a inativa sem uso pode ter saldo inicial (D48 c, e). */
  paraDto(contas: readonly SaldoDaConta[]): SaldosDto {
    return {
      contas: contas.map(({ id, nome, tipo, ativo, saldoAtual }) => ({
        id,
        nome,
        tipo,
        ativo,
        saldoAtual: saldoAtual.paraDecimal(),
      })),
      total: somarValores(contas.map(({ saldoAtual }) => saldoAtual)).paraDecimal(),
    };
  }
}
