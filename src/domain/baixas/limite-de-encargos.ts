import { ErroRegra } from '../../shared/errors/index.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import type { BaixaDaParcela } from './baixa-da-parcela.js';

/** Por que a multa e os juros não cabem no limite. */
export interface EncargosAcimaDoLimite {
  readonly codigo: 'baixa_acima_do_aprovado' | 'encargos_exigem_aprovacao';
  readonly limite: Dinheiro;
  /** Multa e juros da parcela, somados com esta baixa. */
  readonly informado: Dinheiro;
  readonly excesso: Dinheiro;
  /** Valor do título mais multa e juros de todas as parcelas; `null` no título aprovado (D75 i). */
  readonly totalComEncargos: Dinheiro | null;
}

/** Até quanto de multa e juros a parcela aceita. `anteriores`: as baixas não estornadas dela. */
export interface LimiteDeEncargos {
  /** `null` = a baixa cabe no limite. */
  conferir(anteriores: readonly BaixaDaParcela[], atual: BaixaDaParcela): EncargosAcimaDoLimite | null;
}

/** A baixa que não precisa de conferência. */
export const SEM_LIMITE: LimiteDeEncargos = Object.freeze({ conferir: () => null });

/** Acima do limite → 422 com os valores em `detalhes`. */
export function exigirDentroDoLimite(acima: EncargosAcimaDoLimite | null): void {
  if (acima === null) return;
  const { codigo, limite, informado, excesso, totalComEncargos } = acima;
  throw new ErroRegra(codigo, {
    limite: limite.paraDecimal(),
    informado: informado.paraDecimal(),
    excesso: excesso.paraDecimal(),
    ...(totalComEncargos === null ? {} : { totalComEncargos: totalComEncargos.paraDecimal() }),
  });
}
