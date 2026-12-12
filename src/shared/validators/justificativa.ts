import { ErroRegra } from '../errors/index.js';

/**
 * Justificativa das operações críticas (RN-17; mínimo de RN-07b). Decisão do usuário em
 * 2026-12-11: vale para TODA operação da RN-17, contada depois de aparar os espaços.
 */
export const TAMANHO_MINIMO_JUSTIFICATIVA = 10;
export const TAMANHO_MAXIMO_JUSTIFICATIVA = 500;

/**
 * Exige a justificativa de uma operação crítica e devolve o texto aparado. Ausente, vazia ou com
 * menos de 10 caracteres recusa com 422 `justificativa_obrigatoria` (é regra, não formato: o
 * teto de 500 já foi conferido pelo `JustificativaSchema`). O service chama antes de gravar.
 */
export function exigirJustificativa(texto: string | undefined): string {
  const aparado = texto?.trim() ?? '';
  if (aparado.length < TAMANHO_MINIMO_JUSTIFICATIVA) {
    throw new ErroRegra('justificativa_obrigatoria', { minimo: TAMANHO_MINIMO_JUSTIFICATIVA });
  }
  return aparado;
}
