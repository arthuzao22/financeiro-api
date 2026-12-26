import type { ExtratoDaConta } from '../../../domain/contas-financeiras/extrato-da-conta.js';
import type { TipoDeContaFinanceira } from '../../../domain/contas-financeiras/tipo-de-conta-financeira.js';
import type { Periodo } from '../../../domain/valores/periodo.js';
import type { ContaDoExtrato } from '../repositories/extrato.repository.js';

export interface DiaDoExtratoDto {
  readonly data: string;
  readonly entradas: string;
  readonly saidas: string;
  readonly quantidade: number;
  readonly saldo: string;
}

/** `GET /contas/:id/extrato` (D85 d a h). */
export interface ExtratoDto {
  readonly conta: {
    readonly id: string;
    readonly nome: string;
    readonly tipo: TipoDeContaFinanceira;
    readonly ativo: boolean;
    readonly dataSaldoInicial: string;
  };
  readonly inicio: string;
  readonly fim: string;
  readonly saldoAnterior: string;
  readonly entradas: string;
  readonly saidas: string;
  readonly saldoFinal: string;
  readonly dias: readonly DiaDoExtratoDto[];
}

export interface PartesDoExtrato {
  readonly conta: ContaDoExtrato;
  /** O efetivo, já ajustado ao corte. */
  readonly periodo: Periodo;
  readonly extrato: ExtratoDaConta;
}

export class ExtratoMapper {
  paraDto({ conta, periodo, extrato }: PartesDoExtrato): ExtratoDto {
    const { id, nome, tipo, ativo, dataSaldoInicial } = conta;
    return {
      conta: { id, nome, tipo, ativo, dataSaldoInicial: dataSaldoInicial.paraTexto() },
      inicio: periodo.inicio.paraTexto(),
      fim: periodo.fim.paraTexto(),
      saldoAnterior: extrato.saldoAnterior.paraDecimal(),
      entradas: extrato.entradas.paraDecimal(),
      saidas: extrato.saidas.paraDecimal(),
      saldoFinal: extrato.saldoFinal.paraDecimal(),
      dias: extrato.dias.map((dia) => ({
        data: dia.data.paraTexto(),
        entradas: dia.entradas.paraDecimal(),
        saidas: dia.saidas.paraDecimal(),
        quantidade: dia.quantidade,
        saldo: dia.saldo.paraDecimal(),
      })),
    };
  }
}
