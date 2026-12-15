import { createHmac, timingSafeEqual } from 'node:crypto';
import { Base32 } from './base32.js';
import type { GeradorDeAleatorios } from './gerador-de-aleatorios.js';

/** RFC 6238 com os parâmetros que todo app autenticador aceita: HMAC-SHA1, 6 dígitos, 30 s. */
const ALGORITMO_HMAC = 'sha1';
const ALGORITMO_URI = 'SHA1';
const DIGITOS = 6;
const BASE_DECIMAL = 10;
const MODULO = BASE_DECIMAL ** DIGITOS;
const SEGUNDOS_POR_PASSO = 30;
const MS_POR_SEGUNDO = 1000;
/** Tolerância de relógio: aceita o passo anterior e o seguinte. */
const JANELA = 1;
/** RFC 4226 §4: segredo de 160 bits. */
const BYTES_SEGREDO = 20;
const BYTES_CONTADOR = 8;
/** RFC 4226 §5.3 (truncamento dinâmico). */
const MASCARA_DESLOCAMENTO = 0x0f;
const MASCARA_SEM_SINAL = 0x7fffffff;
const FORMATO_CODIGO = /^\d{6}$/;

export interface VerificacaoTotp {
  readonly valido: boolean;
  /** Passo aceito (guardar como o novo `ultimoPasso`); null se o código não vale. */
  readonly passo: number | null;
}

export interface TentativaTotp {
  /** Segredo em Base32 (já decifrado). */
  readonly segredo: string;
  readonly codigo: string;
  readonly agora: Date;
  /** Último passo aceito para este usuário; null se nunca usou. */
  readonly ultimoPasso: number | null;
}

export interface DadosDoOtpauth {
  readonly emissor: string;
  readonly conta: string;
  /** Segredo em Base32 sem preenchimento. */
  readonly segredo: string;
}

/** TOTP (RFC 6238) sobre HOTP (RFC 4226). O segredo circula em Base32, como nos apps. */
export class Totp {
  constructor(private readonly aleatorios: GeradorDeAleatorios) {}

  gerarSegredo(): string {
    return Base32.codificar(this.aleatorios.bytes(BYTES_SEGREDO));
  }

  passoEm(agora: Date): number {
    return Math.floor(agora.getTime() / MS_POR_SEGUNDO / SEGUNDOS_POR_PASSO);
  }

  codigoNoPasso(segredo: string, passo: number): string {
    const contador = Buffer.alloc(BYTES_CONTADOR);
    contador.writeBigUInt64BE(BigInt(passo));
    const hmac = createHmac(ALGORITMO_HMAC, Base32.decodificar(segredo)).update(contador).digest();
    const deslocamento = (hmac.at(-1) ?? 0) & MASCARA_DESLOCAMENTO;
    const binario = hmac.readUInt32BE(deslocamento) & MASCARA_SEM_SINAL;
    return String(binario % MODULO).padStart(DIGITOS, '0');
  }

  /**
   * Aceita o código do passo atual ou de um vizinho (±1), desde que o passo seja maior que o
   * `ultimoPasso` já usado (anti-replay). Compara em tempo constante e testa todos os candidatos.
   */
  verificar({ segredo, codigo, agora, ultimoPasso }: TentativaTotp): VerificacaoTotp {
    if (!FORMATO_CODIGO.test(codigo)) return { valido: false, passo: null };
    const recebido = Buffer.from(codigo);
    const minimo = ultimoPasso ?? -1;
    const aceitos = this.candidatos(agora)
      .filter((passo) => passo > minimo)
      .filter((passo) => timingSafeEqual(Buffer.from(this.codigoNoPasso(segredo, passo)), recebido));
    const passo = aceitos.at(-1) ?? null;
    return { valido: passo !== null, passo };
  }

  otpauthUri({ emissor, conta, segredo }: DadosDoOtpauth): string {
    const rotulo = `${encodeURIComponent(emissor)}:${encodeURIComponent(conta)}`;
    const parametros = [
      `secret=${encodeURIComponent(segredo)}`,
      `issuer=${encodeURIComponent(emissor)}`,
      `algorithm=${ALGORITMO_URI}`,
      `digits=${String(DIGITOS)}`,
      `period=${String(SEGUNDOS_POR_PASSO)}`,
    ];
    return `otpauth://totp/${rotulo}?${parametros.join('&')}`;
  }

  private candidatos(agora: Date): number[] {
    const atual = this.passoEm(agora);
    const passos: number[] = [];
    for (let delta = -JANELA; delta <= JANELA; delta++) passos.push(atual + delta);
    return passos;
  }
}
