import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CodigosDeRecuperacao } from '../codigos-de-recuperacao.js';
import type { GeradorDeAleatorios } from '../gerador-de-aleatorios.js';

/** Gerador roteirizado: cada chamada devolve o que a função mandar (recebe o número da chamada). */
class AleatoriosRoteirizados implements GeradorDeAleatorios {
  private chamadas = 0;

  constructor(private readonly roteiro: (quantidade: number, chamada: number) => number[]) {}

  bytes(quantidade: number): Buffer {
    this.chamadas++;
    return Buffer.from(this.roteiro(quantidade, this.chamadas));
  }
}

/** Bytes 0, 1, 2, ... em sequência (volta ao 0 depois do 255). */
const sequenciais = (): AleatoriosRoteirizados => {
  let proximo = 0;
  return new AleatoriosRoteirizados((quantidade) =>
    Array.from({ length: quantidade }, () => proximo++ % 256),
  );
};

/** As duas primeiras chamadas devolvem os mesmos bytes: força colisão de códigos. */
const repetidos = (): AleatoriosRoteirizados =>
  new AleatoriosRoteirizados((quantidade, chamada) =>
    Array<number>(quantidade).fill(chamada <= 2 ? 0 : chamada),
  );

/** Chave fixa de teste (32 bytes); na aplicação vem do HKDF da `SEGUNDO_FATOR_CHAVE_CIFRA`. */
const CHAVE = Buffer.alloc(32, 7);
const OUTRA_CHAVE = Buffer.alloc(32, 9);

const hmac = (texto: string, chave: Buffer = CHAVE): string =>
  createHmac('sha256', chave).update(texto).digest('hex');
const sha256 = (texto: string): string => createHash('sha256').update(texto).digest('hex');

describe('CodigosDeRecuperacao: gerar', () => {
  const codigos = new CodigosDeRecuperacao(sequenciais(), CHAVE).gerar();

  it('gera 10 códigos distintos no formato xxxxx-xxxxx', () => {
    expect(codigos).toHaveLength(10);
    expect(new Set(codigos.map((c) => c.codigo)).size).toBe(10);
    for (const { codigo } of codigos) expect(codigo).toMatch(/^[2-9a-hjkmnp-z]{5}-[2-9a-hjkmnp-z]{5}$/);
  });

  it('nenhum caractere ambíguo (0, 1, i, l, o)', () => {
    expect(codigos.map((c) => c.codigo).join('')).not.toMatch(/[01ilo]/);
  });

  it('o hash é o HMAC-SHA256 em hex (64 caracteres) do código normalizado, com a chave injetada', () => {
    for (const { codigo, hash } of codigos) {
      expect(hash).toBe(hmac(codigo.replace('-', '')));
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('o hash não é o sha256 puro do código (sem a chave não se testa por força bruta)', () => {
    for (const { codigo, hash } of codigos) expect(hash).not.toBe(sha256(codigo.replace('-', '')));
  });

  it('chaves diferentes dão hashes diferentes para o mesmo código', () => {
    const [gerado] = codigos;
    const outra = new CodigosDeRecuperacao(sequenciais(), OUTRA_CHAVE);
    expect(outra.hash(gerado?.codigo ?? '')).toBe(hmac((gerado?.codigo ?? '').replace('-', ''), OUTRA_CHAVE));
    expect(outra.hash(gerado?.codigo ?? '')).not.toBe(gerado?.hash);
  });

  it('descarta bytes que enviesariam o sorteio (>= 248)', () => {
    const primeiro = new CodigosDeRecuperacao(sequenciais(), CHAVE).gerar()[0];
    expect(primeiro?.codigo).toBe('23456-789ab');
  });

  it('não repete código mesmo se o gerador devolver os mesmos bytes', () => {
    const gerados = new CodigosDeRecuperacao(repetidos(), CHAVE).gerar();
    expect(new Set(gerados.map((c) => c.codigo)).size).toBe(10);
  });
});

describe('CodigosDeRecuperacao: normalizar e conferir', () => {
  it('normaliza maiúsculas, hífen e espaços', () => {
    expect(CodigosDeRecuperacao.normalizar(' ABCDE-fghjk ')).toBe('abcdefghjk');
    expect(CodigosDeRecuperacao.normalizar('abcde fghjk')).toBe('abcdefghjk');
  });

  it('o hash do que o usuário digita bate com o do código gerado', () => {
    const codigos = new CodigosDeRecuperacao(sequenciais(), CHAVE);
    const [gerado] = codigos.gerar();
    const digitado = (gerado?.codigo ?? '').toUpperCase().replace('-', ' ');
    expect(codigos.hash(digitado)).toBe(gerado?.hash);
  });

  it('formatoValido aceita 10 caracteres do alfabeto e recusa o resto', () => {
    expect(CodigosDeRecuperacao.formatoValido('ABCDE-FGHJK')).toBe(true);
    for (const invalido of ['abcde-fghj', 'abcde-fghjkm', 'abcde-fghj0', 'abcde-fghjl', '']) {
      expect(CodigosDeRecuperacao.formatoValido(invalido), invalido).toBe(false);
    }
  });
});
