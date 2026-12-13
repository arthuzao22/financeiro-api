import { describe, expect, it } from 'vitest';
import { HasherDeSenha } from '../hasher-de-senha.js';

const hasher = new HasherDeSenha();
const SENHA = 'Senha-Correta-123';

describe('HasherDeSenha (Argon2id, docs/02 §6)', () => {
  it('gera hash Argon2id com os parâmetros da OWASP e sem a senha em claro', async () => {
    const hash = await hasher.gerarHash(SENHA);
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(hash).not.toContain(SENHA);
  });

  it('dois hashes da mesma senha diferem (sal aleatório) e ambos conferem', async () => {
    const [a, b] = await Promise.all([hasher.gerarHash(SENHA), hasher.gerarHash(SENHA)]);
    expect(a).not.toBe(b);
    expect(await hasher.confere(a, SENHA)).toBe(true);
    expect(await hasher.confere(b, SENHA)).toBe(true);
  });

  it('senha errada não confere', async () => {
    const hash = await hasher.gerarHash(SENHA);
    expect(await hasher.confere(hash, 'senha-errada')).toBe(false);
    expect(await hasher.confere(hash, '')).toBe(false);
  });

  it.each([
    ['marcador de senha inutilizável', '!'],
    ['marcador com sufixo (convite)', '!convite'],
    ['texto qualquer', 'hash'],
    ['vazio', ''],
    ['argon2 truncado', '$argon2id$v=19$m=19456,t=2,p=1$'],
  ])('hash malformado (%s) devolve false, sem lançar', async (_caso, hash) => {
    await expect(hasher.confere(hash, SENHA)).resolves.toBe(false);
    await expect(hasher.confere(hash, hash)).resolves.toBe(false);
  });
});
