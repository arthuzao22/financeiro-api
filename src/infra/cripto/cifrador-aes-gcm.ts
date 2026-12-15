import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Cifrador } from '../../domain/autenticacao/cifrador.js';
import { ErroDeDecifragem } from '../../domain/autenticacao/erro-de-decifragem.js';

const ALGORITMO = 'aes-256-gcm';
const VERSAO = 'v1';
const SEPARADOR = ':';
const BYTES_CHAVE = 32;
const BYTES_IV = 12;
const BYTES_TAG = 16;
/** versão, IV, tag e dado. */
const SEGMENTOS = 4;

export interface ChavesDeCifra {
  readonly atual: Buffer;
  /** Só decifra: vale durante a troca da chave, até tudo ser recifrado com a atual. */
  readonly anterior?: Buffer;
}

interface Partes {
  readonly iv: Buffer;
  readonly tag: Buffer;
  readonly dado: Buffer;
}

/**
 * AES-256-GCM com IV aleatório de 12 bytes e AAD obrigatória.
 * Formato: `v1:<iv b64url>:<tag b64url>:<dado b64url>`.
 */
export class CifradorAesGcm implements Cifrador {
  private readonly atual: Buffer;
  /** Ordem de tentativa ao decifrar: a atual, depois a anterior. */
  private readonly chaves: readonly Buffer[];

  constructor({ atual, anterior }: ChavesDeCifra) {
    const lista = anterior === undefined ? [atual] : [atual, anterior];
    if (lista.some((chave) => chave.length !== BYTES_CHAVE)) {
      throw new Error(`A chave de cifra precisa ter ${String(BYTES_CHAVE)} bytes.`);
    }
    this.atual = atual;
    this.chaves = lista;
  }

  /** Converte a chave da variável de ambiente (base64 de 32 bytes). */
  static chaveDeBase64(base64: string): Buffer {
    return Buffer.from(base64, 'base64');
  }

  cifrar(texto: string, aad: string): string {
    const iv = randomBytes(BYTES_IV);
    const cifra = createCipheriv(ALGORITMO, this.atual, iv, { authTagLength: BYTES_TAG });
    cifra.setAAD(Buffer.from(aad, 'utf8'));
    const dado = Buffer.concat([cifra.update(texto, 'utf8'), cifra.final()]);
    const tag = cifra.getAuthTag();
    const partes = [iv, tag, dado].map((parte) => parte.toString('base64url'));
    return [VERSAO, ...partes].join(SEPARADOR);
  }

  decifrar(cifrado: string, aad: string): string {
    const partes = CifradorAesGcm.separar(cifrado);
    for (const chave of this.chaves) {
      const texto = CifradorAesGcm.tentar(chave, partes, aad);
      if (texto !== null) return texto;
    }
    throw new ErroDeDecifragem();
  }

  private static separar(cifrado: string): Partes {
    const segmentos = cifrado.split(SEPARADOR);
    if (segmentos.length !== SEGMENTOS || segmentos[0] !== VERSAO) throw new ErroDeDecifragem();
    const [, iv = '', tag = '', dado = ''] = segmentos;
    const partes = {
      iv: CifradorAesGcm.bytes(iv),
      tag: CifradorAesGcm.bytes(tag),
      dado: CifradorAesGcm.bytes(dado),
    };
    if (partes.iv.length !== BYTES_IV || partes.tag.length !== BYTES_TAG) throw new ErroDeDecifragem();
    return partes;
  }

  private static bytes(base64url: string): Buffer {
    if (!/^[A-Za-z0-9_-]*$/.test(base64url)) throw new ErroDeDecifragem();
    return Buffer.from(base64url, 'base64url');
  }

  private static tentar(chave: Buffer, partes: Partes, aad: string): string | null {
    try {
      const decifra = createDecipheriv(ALGORITMO, chave, partes.iv, { authTagLength: BYTES_TAG });
      decifra.setAAD(Buffer.from(aad, 'utf8'));
      decifra.setAuthTag(partes.tag);
      return Buffer.concat([decifra.update(partes.dado), decifra.final()]).toString('utf8');
    } catch {
      return null;
    }
  }
}
