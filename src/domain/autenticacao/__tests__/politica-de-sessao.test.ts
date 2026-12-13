import { describe, expect, it } from 'vitest';
import { PoliticaDeSessao } from '../politica-de-sessao.js';

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;
const AGORA = new Date('2026-12-13T12:00:00.000Z');
const antes = (ms: number): Date => new Date(AGORA.getTime() - ms);

const politica = new PoliticaDeSessao();

describe('PoliticaDeSessao (docs/02 §6: 12 h sem uso, 7 dias no máximo)', () => {
  it('a duração máxima é 7 dias (também o maxAge do cookie)', () => {
    expect(PoliticaDeSessao.DURACAO_MAXIMA_MS).toBe(7 * DIA);
  });

  it('expiraEm é a criação + 7 dias, sem mexer na data recebida', () => {
    const criada = new Date(AGORA);
    expect(politica.expiraEm(criada).toISOString()).toBe('2026-12-20T12:00:00.000Z');
    expect(criada.toISOString()).toBe(AGORA.toISOString());
  });

  it('em uso até 12 h menos 1 ms sem uso; com 12 h exatas ou mais, ociosa', () => {
    expect(politica.estaEmUso(AGORA, AGORA)).toBe(true);
    expect(politica.estaEmUso(antes(12 * HORA - 1), AGORA)).toBe(true);
    expect(politica.estaEmUso(antes(12 * HORA), AGORA)).toBe(false);
    expect(politica.estaEmUso(antes(13 * HORA), AGORA)).toBe(false);
  });

  it('último uso no futuro (relógios diferentes) continua em uso', () => {
    expect(politica.estaEmUso(new Date(AGORA.getTime() + MINUTO), AGORA)).toBe(true);
  });

  it('registra o uso só a cada 5 min (evita um UPDATE por requisição)', () => {
    expect(politica.precisaRegistrarUso(AGORA, AGORA)).toBe(false);
    expect(politica.precisaRegistrarUso(antes(5 * MINUTO - 1), AGORA)).toBe(false);
    expect(politica.precisaRegistrarUso(antes(5 * MINUTO), AGORA)).toBe(true);
    expect(politica.precisaRegistrarUso(antes(HORA), AGORA)).toBe(true);
  });
});
