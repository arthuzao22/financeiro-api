import { describe, expect, it } from 'vitest';
import { PoliticaDeTokenSenha } from '../politica-de-token-senha.js';

const AGORA = new Date('2026-12-13T12:00:00.000Z');
const MINUTO = 60_000;
const politica = new PoliticaDeTokenSenha();

describe('PoliticaDeTokenSenha (S1.4: redefinição 30 min, convite 48 h)', () => {
  it('redefinição de senha vale 30 minutos', () => {
    expect(politica.minutos('redefinir_senha')).toBe(30);
    expect(politica.expiraEm('redefinir_senha', AGORA)).toEqual(new Date(AGORA.getTime() + 30 * MINUTO));
  });

  it('convite vale 48 horas (2880 minutos)', () => {
    expect(politica.minutos('convite')).toBe(2880);
    expect(politica.expiraEm('convite', AGORA).toISOString()).toBe('2026-12-15T12:00:00.000Z');
  });

  it('verificação de e-mail do autocadastro (S2.5) vale 48 horas', () => {
    expect(politica.minutos('verificar_email')).toBe(2880);
    expect(politica.expiraEm('verificar_email', AGORA).toISOString()).toBe('2026-12-15T12:00:00.000Z');
  });

  it('não altera a data recebida', () => {
    const agora = new Date(AGORA);
    politica.expiraEm('convite', agora);
    expect(agora).toEqual(AGORA);
  });
});

describe('PoliticaDeTokenSenha.podeEmitirRedefinicao (1 link a cada 2 min, 5 por hora)', () => {
  const segundos = (s: number): Date => new Date(AGORA.getTime() - s * 1000);

  it('sem histórico → pode', () => {
    expect(politica.podeEmitirRedefinicao({ ultimaPendenteCriadaEm: null, emitidasNaJanela: 0 }, AGORA)).toBe(
      true,
    );
  });

  it('pendente criado há 119 s → não; há 120 s → pode (limite exato)', () => {
    expect(
      politica.podeEmitirRedefinicao({ ultimaPendenteCriadaEm: segundos(119), emitidasNaJanela: 1 }, AGORA),
    ).toBe(false);
    expect(
      politica.podeEmitirRedefinicao({ ultimaPendenteCriadaEm: segundos(120), emitidasNaJanela: 1 }, AGORA),
    ).toBe(true);
  });

  it('4 na janela e sem pendente → pode; 5 → não, mesmo sem pendente', () => {
    expect(politica.podeEmitirRedefinicao({ ultimaPendenteCriadaEm: null, emitidasNaJanela: 4 }, AGORA)).toBe(
      true,
    );
    expect(politica.podeEmitirRedefinicao({ ultimaPendenteCriadaEm: null, emitidasNaJanela: 5 }, AGORA)).toBe(
      false,
    );
    expect(
      politica.podeEmitirRedefinicao({ ultimaPendenteCriadaEm: segundos(3600), emitidasNaJanela: 6 }, AGORA),
    ).toBe(false);
  });

  it('inicioDaJanela = agora − 1 h', () => {
    expect(politica.inicioDaJanela(AGORA).toISOString()).toBe('2026-12-13T11:00:00.000Z');
  });

  it('o intervalo mínimo é de 120 s', () => {
    expect(politica.segundosEntreRedefinicoes).toBe(120);
  });
});

describe('PoliticaDeTokenSenha: teto de convites por destinatário (S1.7, D32 (l))', () => {
  it('inicioDaJanelaDoConvite = agora − 24 h, sem alterar a data recebida', () => {
    const agora = new Date(AGORA);
    expect(politica.inicioDaJanelaDoConvite(agora).toISOString()).toBe('2026-12-12T12:00:00.000Z');
    expect(agora.getTime()).toBe(AGORA.getTime());
  });

  it.each([
    [0, true],
    [9, true],
    [10, false],
    [11, false],
  ])('%i convites emitidos em 24 h → pode emitir outro: %s', (emitidos, pode) => {
    expect(politica.podeEmitirConvite(emitidos)).toBe(pode);
  });
});
