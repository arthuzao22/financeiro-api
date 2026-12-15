import { createHmac } from 'node:crypto';
import type { GeradorDeAleatorios } from './gerador-de-aleatorios.js';

/** Sem 0/o, 1/l/i: nada que se confunda ao ler ou digitar. 31 caracteres. */
const ALFABETO = '23456789abcdefghjkmnpqrstuvwxyz';
const QUANTIDADE = 10;
const CARACTERES_POR_BLOCO = 5;
const BLOCOS = 2;
const CARACTERES = CARACTERES_POR_BLOCO * BLOCOS;
const VALORES_POR_BYTE = 256;
/** Rejeição para não enviesar: só bytes abaixo do maior múltiplo de 31 que cabe em um byte. */
const LIMITE_SEM_VIES = VALORES_POR_BYTE - (VALORES_POR_BYTE % ALFABETO.length);
const FORMATO_NORMALIZADO = new RegExp(`^[${ALFABETO}]{${String(CARACTERES)}}$`);

export interface CodigoDeRecuperacao {
  /** Mostrado uma única vez ao usuário (`xxxxx-xxxxx`); nunca vai para o banco nem para o log. */
  readonly codigo: string;
  /** HMAC-SHA256 em hex do código normalizado, com a chave do servidor: é o que o banco guarda. */
  readonly hash: string;
}

/**
 * Os 10 códigos de uso único que substituem o TOTP quando o usuário perde o app. O hash é um
 * HMAC-SHA256 com a chave do servidor (derivada da chave de cifra do 2FA): quem lê só o banco não
 * consegue testar os ~50 bits de cada código por força bruta.
 */
export class CodigosDeRecuperacao {
  constructor(
    private readonly aleatorios: GeradorDeAleatorios,
    private readonly chave: Buffer,
  ) {}

  gerar(): readonly CodigoDeRecuperacao[] {
    const codigos = new Set<string>();
    while (codigos.size < QUANTIDADE) codigos.add(this.umCodigo());
    return [...codigos].map((codigo) => ({ codigo, hash: this.hash(codigo) }));
  }

  /** Minúsculas, sem hífen nem espaço: o usuário pode digitar `ABCDE-FGHJK` ou `abcde fghjk`. */
  static normalizar(codigo: string): string {
    return codigo.toLowerCase().replace(/[\s-]/g, '');
  }

  /** O que se compara com o hash guardado (64 caracteres hex). */
  hash(codigo: string): string {
    return createHmac('sha256', this.chave).update(CodigosDeRecuperacao.normalizar(codigo)).digest('hex');
  }

  /** Formato antes de consultar o banco (evita busca com lixo). */
  static formatoValido(codigo: string): boolean {
    return FORMATO_NORMALIZADO.test(CodigosDeRecuperacao.normalizar(codigo));
  }

  private umCodigo(): string {
    let caracteres = '';
    while (caracteres.length < CARACTERES) caracteres += this.caracteresSemVies();
    const texto = caracteres.slice(0, CARACTERES);
    return `${texto.slice(0, CARACTERES_POR_BLOCO)}-${texto.slice(CARACTERES_POR_BLOCO)}`;
  }

  private caracteresSemVies(): string {
    return [...this.aleatorios.bytes(CARACTERES)]
      .filter((byte) => byte < LIMITE_SEM_VIES)
      .map((byte) => ALFABETO.charAt(byte % ALFABETO.length))
      .join('');
  }
}
