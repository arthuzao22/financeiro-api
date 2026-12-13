import { SENHAS_COMUNS } from './senhas-comuns.js';

/** Valores do ZGo (`PoliticaDeSenha`): 8 a 200 caracteres. */
export const TAMANHO_MINIMO_SENHA = 8;
export const TAMANHO_MAXIMO_SENHA = 200;

/**
 * Marcador de senha inutilizável (`docs/02` §4.2): `senha_hash` que começa com ele não é hash
 * (nenhum Argon2id começa com '!'). O usuário criado pelo convite nasce assim.
 */
export const MARCADOR_SENHA_INUTILIZAVEL = '!';

export function ehSenhaInutilizavel(senhaHash: string): boolean {
  return senhaHash.startsWith(MARCADOR_SENHA_INUTILIZAVEL);
}

export type MotivoSenhaRecusada = 'curta' | 'longa' | 'comum';

/**
 * Senha nova (redefinição e aceite de convite): 8 a 200 caracteres e fora da lista de senhas
 * comuns (`SENHAS_COMUNS`, comparada em minúsculas). Copiada do ZGo.
 */
export class PoliticaDeSenha {
  /** `null` quando a senha é aceita. */
  motivoDeRecusa(senha: string): MotivoSenhaRecusada | null {
    if (senha.length < TAMANHO_MINIMO_SENHA) return 'curta';
    if (senha.length > TAMANHO_MAXIMO_SENHA) return 'longa';
    if (SENHAS_COMUNS.has(senha.toLowerCase())) return 'comum';
    return null;
  }
}
