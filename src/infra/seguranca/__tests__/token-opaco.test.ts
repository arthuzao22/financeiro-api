import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TokenOpaco } from '../token-opaco.js';

describe('TokenOpaco (cookie sid; só o sha256 vai ao banco)', () => {
  it('gera 32 bytes em base64url (43 caracteres) que passam no FORMATO', () => {
    const { token } = TokenOpaco.gerar();
    expect(token).toMatch(TokenOpaco.FORMATO);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
  });

  it('o hash é o sha256 em hex do token, e não contém o token', () => {
    const { token, hash } = TokenOpaco.gerar();
    expect(hash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(TokenOpaco.hash(token)).toBe(hash);
    expect(hash).not.toContain(token);
  });

  it('cada token é único', () => {
    const tokens = new Set(Array.from({ length: 200 }, () => TokenOpaco.gerar().token));
    expect(tokens.size).toBe(200);
  });

  it('o hash (64 hex) não passa no FORMATO: o hash vazado do banco não serve de cookie', () => {
    const { hash } = TokenOpaco.gerar();
    expect(TokenOpaco.FORMATO.test(hash)).toBe(false);
  });

  it.each([
    ['vazio', ''],
    ['42 caracteres', 'a'.repeat(42)],
    ['44 caracteres', 'a'.repeat(44)],
    ['base64 com + e /', `${'a'.repeat(41)}+/`],
    ['com preenchimento', `${'a'.repeat(42)}=`],
  ])('FORMATO recusa %s', (_caso, token) => {
    expect(TokenOpaco.FORMATO.test(token)).toBe(false);
  });
});
