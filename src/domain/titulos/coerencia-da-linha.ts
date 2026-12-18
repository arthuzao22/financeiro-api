import { ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';

/** Campos da linha digitável que se conferem com a parcela. */
export type CampoDaLinha = 'valor' | 'vencimento';

/** O que a linha traz (nulo = não traz). */
export interface LidoDaLinha {
  readonly valor: Dinheiro | null;
  readonly vencimento: DataDeNegocio | null;
}

/** A parcela única do título com linha digitável. */
export interface ParcelaDaLinha {
  readonly valor: Dinheiro;
  readonly vencimento: DataDeNegocio;
}

/**
 * D52 (d): os campos em que a linha diverge da parcela. Só confere o que a linha traz: boleto com
 * valor 0 não confere valor; arrecadação e fator 0000 não conferem vencimento.
 */
export function divergenciasDaLinha(linha: LidoDaLinha, parcela: ParcelaDaLinha): CampoDaLinha[] {
  const valor = linha.valor !== null && !linha.valor.igual(parcela.valor);
  const vencimento = linha.vencimento !== null && !linha.vencimento.igual(parcela.vencimento);
  return [...(valor ? ['valor' as const] : []), ...(vencimento ? ['vencimento' as const] : [])];
}

/**
 * Divergência → 422 `linha_digitavel_divergente` com `detalhes.campos` e o que a linha traz nesses
 * campos (`valorDaLinha`, `vencimentoDaLinha`); a linha em si nunca volta no erro.
 */
export function exigirLinhaCoerente(linha: LidoDaLinha, parcela: ParcelaDaLinha): void {
  const campos = divergenciasDaLinha(linha, parcela);
  if (campos.length === 0) return;
  throw new ErroRegra('linha_digitavel_divergente', {
    campos,
    ...(campos.includes('valor') ? { valorDaLinha: linha.valor?.paraDecimal() ?? null } : {}),
    ...(campos.includes('vencimento') ? { vencimentoDaLinha: linha.vencimento?.paraTexto() ?? null } : {}),
  });
}
