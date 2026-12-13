import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { uuidDaChave } from '../uuid-de-chave.js';

const FORMATO_V8 = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('uuidDaChave (id determinístico do job do pg-boss)', () => {
  it('a mesma chave dá sempre o mesmo UUID', () => {
    expect(uuidDaChave('auth.enviar-email:outbox:42')).toBe(uuidDaChave('auth.enviar-email:outbox:42'));
  });

  it('é um UUID válido, versão 8 e variante RFC (10xx)', () => {
    for (const chave of ['', 'a', 'auth.enviar-email:outbox:1', 'ç'.repeat(500)]) {
      const id = uuidDaChave(chave);
      expect(id, chave).toMatch(FORMATO_V8);
      expect(z.uuid().safeParse(id).success, chave).toBe(true);
      expect(id.charAt(19)).toMatch(/^a$/);
    }
  });

  it('chaves diferentes dão ids diferentes (inclusive as que só mudam um caractere)', () => {
    const ids = new Set(Array.from({ length: 1000 }, (_, i) => uuidDaChave(`outbox:${String(i)}`)));
    expect(ids.size).toBe(1000);
    expect(uuidDaChave('outbox:1')).not.toBe(uuidDaChave('outbox:10'));
  });

  it('valor fixo: sha256 da chave com versão e variante marcadas (mudar o algoritmo duplicaria jobs)', () => {
    // sha256('outbox:1') começa com 8dc1dad3ff72763d7c13bed2c3061d2f.
    expect(uuidDaChave('outbox:1')).toBe('8dc1dad3-ff72-863d-ac13-bed2c3061d2f');
  });
});
