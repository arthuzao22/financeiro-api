import { z } from 'zod';

/**
 * Teto do token e da senha nova só contra corpo abusivo. O formato do token (43 caracteres
 * base64url) e a política de senha (`PoliticaDeSenha`: 8 a 200, fora das comuns) são conferidos
 * no service, que responde 422 `token_invalido` ou `senha_fraca`.
 */
const TAMANHO_MAXIMO_TOKEN = 200;
const TAMANHO_MAXIMO_SENHA_RECEBIDA = 1024;

export const TokenDoLinkSchema = z
  .string()
  .min(1)
  .max(TAMANHO_MAXIMO_TOKEN)
  .describe('Token do link do e-mail (parâmetro token da URL)');

export const SenhaNovaSchema = z
  .string()
  .min(1)
  .max(TAMANHO_MAXIMO_SENHA_RECEBIDA)
  .describe('Senha nova: 8 a 200 caracteres, fora da lista de senhas comuns (senão 422 senha_fraca)');
