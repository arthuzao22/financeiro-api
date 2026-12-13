import { createHash } from 'node:crypto';

const CARACTERES_HEX_DO_UUID = 32;
const POSICAO_VERSAO = 12;
const POSICAO_VARIANTE = 16;
/** Versão 8 (RFC 9562, formato livre) e variante RFC (`10xx`: `a` em hex). */
const VERSAO_8 = '8';
const VARIANTE_RFC = 'a';
/** Os 32 caracteres hex nos grupos 8-4-4-4-12. */
const GRUPOS_DO_UUID = /^(.{8})(.{4})(.{4})(.{4})(.{12})$/;

/**
 * UUID determinístico (sha256 do texto, versão 8): a mesma chave dá sempre o mesmo id. Usado como
 * id do job do pg-boss, para o mesmo pedido não virar dois jobs (`ON CONFLICT DO NOTHING`).
 */
export function uuidDaChave(chave: string): string {
  const hex = createHash('sha256').update(chave).digest('hex').slice(0, CARACTERES_HEX_DO_UUID);
  const marcado =
    hex.slice(0, POSICAO_VERSAO) +
    VERSAO_8 +
    hex.slice(POSICAO_VERSAO + 1, POSICAO_VARIANTE) +
    VARIANTE_RFC +
    hex.slice(POSICAO_VARIANTE + 1);
  return marcado.replace(GRUPOS_DO_UUID, '$1-$2-$3-$4-$5');
}
