import { describe, expect, it } from 'vitest';
import { PoliticaDeBloqueio } from '../politica-de-bloqueio.js';

const AGORA = new Date('2026-12-13T12:00:00.000Z');
const politica = new PoliticaDeBloqueio();

describe('PoliticaDeBloqueio (docs/02 §6: 5 falhas seguidas bloqueiam por 15 min)', () => {
  it('sem bloqueio gravado, não está bloqueado', () => {
    expect(politica.estaBloqueado(null, AGORA)).toBe(false);
  });

  it('bloqueado enquanto bloqueado_ate está no futuro; no instante exato ou depois, liberado', () => {
    expect(politica.estaBloqueado(new Date(AGORA.getTime() + 1), AGORA)).toBe(true);
    expect(politica.estaBloqueado(new Date(AGORA), AGORA)).toBe(false);
    expect(politica.estaBloqueado(new Date(AGORA.getTime() - 1), AGORA)).toBe(false);
  });

  it('bloqueia a partir da 5ª falha seguida, não antes', () => {
    expect([0, 1, 2, 3, 4].map((falhas) => politica.deveBloquear(falhas))).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(politica.deveBloquear(5)).toBe(true);
    expect(politica.deveBloquear(6)).toBe(true);
  });

  it('o bloqueio vale 15 min a partir de agora', () => {
    expect(politica.bloqueioAte(AGORA).toISOString()).toBe('2026-12-13T12:15:00.000Z');
  });
});
