import { ErroRegra } from '../../shared/errors/index.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import { encargosDas, type BaixaDaParcela } from './baixa-da-parcela.js';
import type { PrincipalNaData } from './baixa-sugerida.js';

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
  /**
   * A maior soma de multa e juros que UMA baixa deste principal, nesta data, aceita; nunca negativa; `null` =
   * nada a limita. Já desconta o que as anteriores pagaram. Para encargo maior que zero, `conferir` aceita
   * até ela, inclusive, e recusa um centavo acima. Não é `limite − pago` (D70 e).
   */
  maximoPara(anteriores: readonly BaixaDaParcela[], pagamento: PrincipalNaData): Dinheiro | null;
}

/** A baixa que não precisa de conferência. */
export const SEM_LIMITE: LimiteDeEncargos = Object.freeze({
  conferir: () => null,
  maximoPara: () => null,
});

/** O que a prévia mostra do limite (S6.5b2). */
export interface LimiteNaPrevia {
  readonly maximo: Dinheiro;
  /** A recusa que a baixa com estes encargos daria; `null` = eles cabem. */
  readonly acima: EncargosAcimaDoLimite | null;
}

/**
 * `null` = nada limita. O `maximo` sai mesmo sem encargo sugerido, porque a pessoa pode digitar um. Sem
 * encargo não há o que conferir, como na baixa (D75 c): `conferir` recusaria até o zero no título cuja faixa
 * as outras parcelas já alcançaram.
 */
export function limiteNaPrevia(
  limite: LimiteDeEncargos,
  anteriores: readonly BaixaDaParcela[],
  atual: BaixaDaParcela,
): LimiteNaPrevia | null {
  const maximo = limite.maximoPara(anteriores, atual);
  if (maximo === null) return null;
  return { maximo, acima: encargosDas([atual]).ehZero() ? null : limite.conferir(anteriores, atual) };
}

/** Em string decimal. `totalComEncargos` só no título não aprovado. */
export interface DetalhesDoLimite {
  readonly limite: string;
  readonly informado: string;
  readonly excesso: string;
  readonly totalComEncargos?: string | undefined;
}

/** Os `detalhes` do 422 da baixa, os mesmos que a prévia mostra. */
export function detalhesDoLimite(acima: EncargosAcimaDoLimite): DetalhesDoLimite {
  const { limite, informado, excesso, totalComEncargos } = acima;
  return {
    limite: limite.paraDecimal(),
    informado: informado.paraDecimal(),
    excesso: excesso.paraDecimal(),
    ...(totalComEncargos === null ? {} : { totalComEncargos: totalComEncargos.paraDecimal() }),
  };
}

/** Acima do limite → 422 com os valores em `detalhes`. */
export function exigirDentroDoLimite(acima: EncargosAcimaDoLimite | null): void {
  if (acima !== null) throw new ErroRegra(acima.codigo, { ...detalhesDoLimite(acima) });
}
