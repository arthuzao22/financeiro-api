import { describe, expect, it } from 'vitest';
import { CartaDeLembrete } from '../emails/carta-de-lembrete.js';

const carta = new CartaDeLembrete('https://app.exemplo.test');
const BASE = {
  email: 'ana@teste.local',
  empresa: 'Padaria Sol',
  maisAntiga: new Date('2026-12-20T15:00:00Z'),
};

describe('S5.6e · carta do resumo diário', () => {
  it('uma pendência: singular, com a data e o link', () => {
    const { para, assunto, texto } = carta.escrever({ ...BASE, quantas: 1 });
    expect(para).toBe('ana@teste.local');
    expect(assunto).toBe('"Padaria Sol": 1 título aguarda a sua aprovação');
    expect(texto).toContain('1 título aguarda a sua aprovação no ZFlow. Ele espera desde 20/12/2026.');
    expect(texto).toContain('\nhttps://app.exemplo.test/aprovacoes\n');
  });

  it('várias: plural e a mais antiga', () => {
    const { assunto, texto } = carta.escrever({ ...BASE, quantas: 12 });
    expect(assunto).toBe('"Padaria Sol": 12 títulos aguardam a sua aprovação');
    expect(texto).toContain('O mais antigo espera desde 20/12/2026.');
  });

  it.each([
    ['2026-12-21T02:59:59Z', '20/12/2026'],
    ['2026-12-21T03:00:00Z', '21/12/2026'],
  ])('a data é a de Brasília: %s → %s', (instante, dia) => {
    const { texto } = carta.escrever({ ...BASE, quantas: 1, maisAntiga: new Date(instante) });
    expect(texto).toContain(`desde ${dia}.`);
  });

  it('o nome da empresa entra limpo no assunto: sem quebra de linha nem link', () => {
    const { assunto } = carta.escrever({ ...BASE, quantas: 1, empresa: 'Sol\r\nBcc: x https://golpe.com/a' });
    expect(assunto).not.toMatch(/[\r\n]|golpe\.com|\/\//);
  });
});
