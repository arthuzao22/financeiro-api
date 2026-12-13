import { randomBytes } from 'node:crypto';

const BYTES_UUID = 16;
const BYTES_DO_TEMPO = 6;
const POSICAO_VERSAO = 6;
const POSICAO_VARIANTE = 8;
const MASCARA_VERSAO = 0x0f;
const VERSAO_7 = 0x70;
const MASCARA_VARIANTE = 0x3f;
const VARIANTE_RFC = 0x80;
/** Os 32 caracteres hex nos grupos 8-4-4-4-12. */
const GRUPOS_DO_UUID = /^(.{8})(.{4})(.{4})(.{4})(.{12})$/;

/**
 * UUIDv7 (RFC 9562): 48 bits de milissegundos + bits aleatórios. Os ids nascem na aplicação
 * (`docs/02` §4.1) e ficam em ordem de criação no índice.
 */
export function novoUuidV7(agoraMs: number = Date.now()): string {
  const bytes = randomBytes(BYTES_UUID);
  bytes.writeUIntBE(agoraMs, 0, BYTES_DO_TEMPO);
  bytes.writeUInt8((bytes.readUInt8(POSICAO_VERSAO) & MASCARA_VERSAO) | VERSAO_7, POSICAO_VERSAO);
  bytes.writeUInt8((bytes.readUInt8(POSICAO_VARIANTE) & MASCARA_VARIANTE) | VARIANTE_RFC, POSICAO_VARIANTE);
  return bytes.toString('hex').replace(GRUPOS_DO_UUID, '$1-$2-$3-$4-$5');
}
