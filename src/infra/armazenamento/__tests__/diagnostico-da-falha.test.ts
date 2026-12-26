import { BlobError } from '@vercel/blob';
import { describe, expect, it } from 'vitest';
import { diagnosticoDaFalha } from '../diagnostico-da-falha.js';

const comCausa = (code: unknown): Error => new TypeError('segredo', { cause: { code, host: 'segredo' } });

describe('diagnóstico da falha do storage', () => {
  it.each([
    ['nada', undefined],
    ['texto', 'segredo'],
    ['classe fora da lista', new RangeError('segredo')],
    ['nome trocado', Object.assign(new Error('segredo'), { name: 'segredo' })],
  ])('%s: classe outra, sem status nem causa', (_nome, erro) => {
    expect(diagnosticoDaFalha(erro)).toEqual({ classe: 'outra', statusHttp: null, causa: null });
  });

  it.each(['https://segredo', 'econnreset', 'A B', '', 7, null, undefined])(
    'cause.code %s: não sai',
    (code) => {
      expect(diagnosticoDaFalha(comCausa(code))).toEqual({
        classe: 'TypeError',
        statusHttp: null,
        causa: null,
      });
    },
  );

  it('cause.code no formato de código sai', () => {
    expect(diagnosticoDaFalha(comCausa('ECONNRESET')).causa).toBe('ECONNRESET');
  });

  it.each([
    ['Failed to fetch blob: 403 Forbidden', '403'],
    ['Failed to fetch blob: 4031', null],
    ['Outra mensagem: 403', null],
  ])('status de "%s": %s', (mensagem, statusHttp) => {
    expect(diagnosticoDaFalha(new BlobError(mensagem))).toMatchObject({ classe: 'BlobError', statusHttp });
    expect(diagnosticoDaFalha(new Error(`Vercel Blob: ${mensagem}`)).statusHttp).toBeNull();
  });
});
