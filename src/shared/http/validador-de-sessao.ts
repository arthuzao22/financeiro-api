import type { SessaoValidada } from './requisicao.js';

/**
 * Quem confere o token do cookie e devolve a sessão com o vínculo ativo da empresa ativa. O
 * `SessoesService` (módulo auth) implementa.
 */
export interface ValidadorDeSessao {
  validar(token: string): Promise<SessaoValidada>;
}
