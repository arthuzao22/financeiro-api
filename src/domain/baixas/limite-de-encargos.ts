import type { BaixaDaParcela } from './baixa-da-parcela.js';

/** Até quanto de multa e juros a parcela aceita. `anteriores`: as baixas não estornadas dela. */
export interface LimiteDeEncargos {
  /** Acima do limite → 422. */
  exigir(anteriores: readonly BaixaDaParcela[], atual: BaixaDaParcela): void;
}

/** A baixa que não precisa de conferência. */
export const SEM_LIMITE: LimiteDeEncargos = Object.freeze({ exigir: () => undefined });
