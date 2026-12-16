import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Vigencia } from './vigencia.js';

/** O mínimo de uma assinatura gravada que as decisões de vigência precisam. */
export interface AssinaturaDatada {
  readonly id: string;
  readonly vigencia: Vigencia;
}

/** Uma assinatura que passa a terminar em `vigenteAte` (antes: `vigenteAteAnterior`, nulo = em aberto). */
export interface Fechamento {
  readonly id: string;
  readonly vigenteAte: DataDeNegocio;
  readonly vigenteAteAnterior: DataDeNegocio | null;
}

/** O fechamento de `assinatura` em `ate`. */
export function fecharEm(assinatura: AssinaturaDatada, ate: DataDeNegocio): Fechamento {
  return { id: assinatura.id, vigenteAte: ate, vigenteAteAnterior: assinatura.vigencia.ate };
}

/** A vigência alcança `data` ou depois (em aberto, ou termina em `data` ou mais tarde). */
export function alcanca(assinatura: AssinaturaDatada, data: DataDeNegocio): boolean {
  return assinatura.vigencia.ate?.menorQue(data) !== true;
}
