import type { Guard } from '../estados/tipos.js';

/** O que o guard precisa saber do título. */
export interface ContextoDoTitulo {
  /** Alguma parcela do título tem baixa não estornada. */
  readonly temBaixas: boolean;
}

/** RN-05: título com baixa não é cancelado; estorne as baixas antes → 422 `titulo_com_baixas`. */
export const semBaixasGuard: Guard<ContextoDoTitulo> = {
  codigo: 'titulo_com_baixas',
  permite: (contexto) => !contexto.temBaixas,
};
