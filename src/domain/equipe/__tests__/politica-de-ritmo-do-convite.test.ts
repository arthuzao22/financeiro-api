import { describe, expect, it } from 'vitest';
import { PoliticaDeRitmoDoConvite } from '../politica-de-ritmo-do-convite.js';

const AGORA = new Date('2026-12-14T12:00:00.000Z');
const MINUTO = 60_000;
const politica = new PoliticaDeRitmoDoConvite();

function minutosAntes(minutos: number): Date {
  return new Date(AGORA.getTime() - minutos * MINUTO);
}

describe('PoliticaDeRitmoDoConvite (S1.7, D32 (l))', () => {
  it('inicioDaHora = agora − 1 h e inicioDoDia = agora − 24 h (janelas deslizantes)', () => {
    expect(politica.inicioDaHora(AGORA).toISOString()).toBe('2026-12-14T11:00:00.000Z');
    expect(politica.inicioDoDia(AGORA).toISOString()).toBe('2026-12-13T12:00:00.000Z');
  });

  it('não altera a data recebida', () => {
    const agora = new Date(AGORA);
    politica.inicioDaHora(agora);
    politica.inicioDoDia(agora);
    expect(agora.getTime()).toBe(AGORA.getTime());
  });

  it.each([
    [{ naHora: 0, noDia: 0 }, true],
    [{ naHora: 29, noDia: 199 }, true],
    [{ naHora: 30, noDia: 30 }, false],
    [{ naHora: 31, noDia: 31 }, false],
    [{ naHora: 0, noDia: 200 }, false],
    [{ naHora: 29, noDia: 201 }, false],
  ])('empresa com %o → pode convidar: %s (30 por hora, 200 por dia)', (convites, pode) => {
    expect(politica.empresaPodeConvidar(convites)).toBe(pode);
  });

  it('sem convite anterior e sem reenvio → pode reenviar', () => {
    expect(politica.podeReenviar({ ultimoEm: null, noDia: 0 }, AGORA)).toBe(true);
  });

  it('último há 9 min 59 s → não; há exatamente 10 min → pode (limite exato)', () => {
    const quase = new Date(AGORA.getTime() - 10 * MINUTO + 1000);
    expect(politica.podeReenviar({ ultimoEm: quase, noDia: 0 }, AGORA)).toBe(false);
    expect(politica.podeReenviar({ ultimoEm: minutosAntes(10), noDia: 0 }, AGORA)).toBe(true);
  });

  it('4 reenvios no dia → pode; 5 → não, mesmo com o último há horas', () => {
    expect(politica.podeReenviar({ ultimoEm: minutosAntes(120), noDia: 4 }, AGORA)).toBe(true);
    expect(politica.podeReenviar({ ultimoEm: minutosAntes(120), noDia: 5 }, AGORA)).toBe(false);
    expect(politica.podeReenviar({ ultimoEm: null, noDia: 6 }, AGORA)).toBe(false);
  });

  it('último no futuro (relógio adiantado) → não pode reenviar', () => {
    expect(politica.podeReenviar({ ultimoEm: minutosAntes(-5), noDia: 0 }, AGORA)).toBe(false);
  });
});
