import type { SessaoAutenticada } from './requisicao.js';

/** Quem confere o token do cookie e devolve a sessão. O `SessoesService` (módulo auth) implementa. */
export interface ValidadorDeSessao {
  validar(token: string): Promise<SessaoAutenticada>;
}
