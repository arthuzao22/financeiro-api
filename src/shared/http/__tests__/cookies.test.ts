import { describe, expect, it } from 'vitest';
import { cookieDa, nomesDeCookies } from '../cookies.js';

describe('nomesDeCookies', () => {
  it('com Secure (produção): prefixo __Host-', () => {
    expect(nomesDeCookies(true)).toEqual({ sessao: '__Host-sid', csrf: '__Host-csrf' });
  });

  it('em desenvolvimento (http://localhost): sid e csrf', () => {
    expect(nomesDeCookies(false)).toEqual({ sessao: 'sid', csrf: 'csrf' });
  });
});

describe('cookieDa', () => {
  it('devolve o valor do cookie pedido', () => {
    expect(cookieDa({ cookies: { sid: 'abc', csrf: 'x' } }, 'sid')).toBe('abc');
  });

  it.each([
    ['sem cookies', {}],
    ['cookies null', { cookies: null }],
    ['cookies texto', { cookies: 'sid=abc' }],
    ['outro nome', { cookies: { csrf: 'x' } }],
    ['valor não texto', { cookies: { sid: ['abc'] } }],
    ['valor objeto (cookie JSON)', { cookies: { sid: { a: 1 } } }],
  ])('devolve vazio: %s', (_caso, req) => {
    expect(cookieDa(req, 'sid')).toBe('');
  });

  it('não confunde __Host-sid com sid', () => {
    expect(cookieDa({ cookies: { sid: 'simples' } }, '__Host-sid')).toBe('');
    expect(cookieDa({ cookies: { '__Host-sid': 'seguro' } }, 'sid')).toBe('');
  });
});
