import { describe, expect, it } from 'vitest';
import { CartaDeLembrete, type DadosDoLembrete } from '../emails/carta-de-lembrete.js';

const carta = new CartaDeLembrete('https://app.exemplo.test');
const BASE = {
  email: 'ana@teste.local',
  empresa: 'Padaria Sol',
  maisAntiga: new Date('2026-12-20T15:00:00Z'),
};

const titulos = (titulo: number): Pick<DadosDoLembrete, 'porAssunto'> => ({
  porAssunto: { titulo, excesso: 0 },
});

describe('S5.6e · carta do resumo diário', () => {
  it('uma pendência: singular, com a data e o link', () => {
    const { para, assunto, texto } = carta.escrever({ ...BASE, ...titulos(1) });
    expect(para).toBe('ana@teste.local');
    expect(assunto).toBe('"Padaria Sol": 1 título aguarda a sua aprovação');
    expect(texto).toContain('1 título aguarda a sua aprovação no ZFlow. Ele espera desde 20/12/2026.');
    expect(texto).toContain('\nhttps://app.exemplo.test/aprovacoes\n');
  });

  it('várias: plural e a mais antiga', () => {
    const { assunto, texto } = carta.escrever({ ...BASE, ...titulos(12) });
    expect(assunto).toBe('"Padaria Sol": 12 títulos aguardam a sua aprovação');
    expect(texto).toContain('O mais antigo espera desde 20/12/2026.');
  });

  it.each([
    ['2026-12-21T02:59:59Z', '20/12/2026'],
    ['2026-12-21T03:00:00Z', '21/12/2026'],
  ])('a data é a de Brasília: %s → %s', (instante, dia) => {
    const { texto } = carta.escrever({ ...BASE, ...titulos(1), maisAntiga: new Date(instante) });
    expect(texto).toContain(`desde ${dia}.`);
  });

  it('o nome da empresa entra limpo no assunto: sem quebra de linha nem link', () => {
    const { assunto } = carta.escrever({
      ...BASE,
      ...titulos(1),
      empresa: 'Sol\r\nBcc: x https://golpe.com/a',
    });
    expect(assunto).not.toMatch(/[\r\n]|golpe\.com|\/\//);
  });
});

/** O e-mail da S5.6e, escrito por extenso: sem excesso, nada muda. */
const inteiro = (esperam: string, desde: string): { para: string; assunto: string; texto: string } => ({
  para: 'ana@teste.local',
  assunto: `"Padaria Sol": ${esperam} a sua aprovação`,
  texto:
    `"Padaria Sol": ${esperam} a sua aprovação no ZFlow. ${desde} desde 20/12/2026.\n\n` +
    'Para aprovar ou rejeitar, abra a central de aprovações:\nhttps://app.exemplo.test/aprovacoes\n\n' +
    'Se você participa de mais de uma empresa, confira se esta é a que está aberta no painel.',
});

describe('S6.4d3 · títulos e pedidos de excesso de multa e juros', () => {
  it.each([
    [1, 0, '1 título aguarda', 'Ele espera'],
    [2, 0, '2 títulos aguardam', 'O mais antigo espera'],
    [0, 1, '1 pedido de excesso de multa e juros aguarda', 'Ele espera'],
    [0, 2, '2 pedidos de excesso de multa e juros aguardam', 'O mais antigo espera'],
    [1, 1, '1 título e 1 pedido de excesso de multa e juros aguardam', 'O mais antigo espera'],
    [2, 1, '2 títulos e 1 pedido de excesso de multa e juros aguardam', 'O mais antigo espera'],
    [1, 2, '1 título e 2 pedidos de excesso de multa e juros aguardam', 'O mais antigo espera'],
    [2, 2, '2 títulos e 2 pedidos de excesso de multa e juros aguardam', 'O mais antigo espera'],
  ])('%i do título e %i de excesso: "%s"', (...caso) => {
    const [titulo, excesso, esperam, desde] = caso;
    expect(carta.escrever({ ...BASE, porAssunto: { titulo, excesso } })).toEqual(inteiro(esperam, desde));
  });
});
