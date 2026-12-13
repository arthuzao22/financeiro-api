import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AssinadorCsrf } from '../assinador-csrf.js';

const SEGREDO = 'segredo-de-teste-com-mais-de-32-caracteres';
const SESSAO = '0193b8f0-0000-7000-8000-000000000001';
const OUTRA_SESSAO = '0193b8f0-0000-7000-8000-000000000002';
const assinador = new AssinadorCsrf(SEGREDO);

describe('AssinadorCsrf (double submit assinado)', () => {
  it('o token é o HMAC-SHA256 de csrf:v1:<id da sessão> em base64url, determinístico', () => {
    const esperado = createHmac('sha256', SEGREDO).update(`csrf:v1:${SESSAO}`).digest('base64url');
    expect(assinador.gerar(SESSAO)).toBe(esperado);
    expect(assinador.gerar(SESSAO)).toBe(assinador.gerar(SESSAO));
    expect(assinador.gerar(SESSAO)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('confere o token da própria sessão', () => {
    expect(assinador.confere(SESSAO, assinador.gerar(SESSAO))).toBe(true);
  });

  it('recusa o token de outra sessão', () => {
    expect(assinador.confere(SESSAO, assinador.gerar(OUTRA_SESSAO))).toBe(false);
  });

  it('um HMAC do id sem o domínio csrf:v1: não vale como token (separação de propósito)', () => {
    const semDominio = createHmac('sha256', SEGREDO).update(SESSAO).digest('base64url');
    expect(assinador.confere(SESSAO, semDominio)).toBe(false);
  });

  it('recusa o token assinado com outro segredo', () => {
    const outro = new AssinadorCsrf('outro-segredo-de-teste-com-32-caracteres!');
    expect(assinador.confere(SESSAO, outro.gerar(SESSAO))).toBe(false);
  });

  it.each([
    ['vazio', ''],
    ['curto', 'abc'],
    ['longo', `${'a'.repeat(43)}a`],
    ['o próprio id da sessão', SESSAO],
  ])('recusa token %s sem lançar (tamanhos diferentes)', (_caso, token) => {
    expect(assinador.confere(SESSAO, token)).toBe(false);
  });

  it('recusa token do mesmo tamanho com um caractere trocado', () => {
    const token = assinador.gerar(SESSAO);
    const trocado = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    expect(assinador.confere(SESSAO, trocado)).toBe(false);
  });
});
