import { describe, expect, it } from 'vitest';
import {
  ehSenhaInutilizavel,
  MARCADOR_SENHA_INUTILIZAVEL,
  PoliticaDeSenha,
  TAMANHO_MAXIMO_SENHA,
  TAMANHO_MINIMO_SENHA,
} from '../politica-de-senha.js';
import { SENHAS_COMUNS } from '../senhas-comuns.js';

const politica = new PoliticaDeSenha();

describe('PoliticaDeSenha (S1.4: 8 a 200 caracteres, fora da lista de senhas comuns)', () => {
  it('os limites são 8 e 200', () => {
    expect(TAMANHO_MINIMO_SENHA).toBe(8);
    expect(TAMANHO_MAXIMO_SENHA).toBe(200);
  });

  it('7 caracteres → curta; 8 → aceita (limite inferior exato)', () => {
    expect(politica.motivoDeRecusa('Ab3$xyz')).toBe('curta');
    expect(politica.motivoDeRecusa('Ab3$xyzW')).toBeNull();
  });

  it('vazia → curta', () => {
    expect(politica.motivoDeRecusa('')).toBe('curta');
  });

  it('200 caracteres → aceita; 201 → longa (limite superior exato)', () => {
    expect(politica.motivoDeRecusa('a'.repeat(199) + 'Z')).toBeNull();
    expect(politica.motivoDeRecusa('a'.repeat(200) + 'Z')).toBe('longa');
  });

  it('senha da lista de comuns → comum', () => {
    expect(politica.motivoDeRecusa('password')).toBe('comum');
    expect(politica.motivoDeRecusa('senha123')).toBe('comum');
  });

  it('a comparação com a lista ignora maiúsculas', () => {
    expect(politica.motivoDeRecusa('PassWord123')).toBe('comum');
    expect(politica.motivoDeRecusa('FLAMENGO')).toBe('comum');
  });

  it('comum com 8+ caracteres é recusada por ser comum, não pelo tamanho', () => {
    expect(politica.motivoDeRecusa('12345678')).toBe('comum');
  });

  it('a lista só tem senhas com 8+ caracteres e em minúsculas (as outras seriam inalcançáveis)', () => {
    for (const senha of SENHAS_COMUNS) {
      expect(senha.length, senha).toBeGreaterThanOrEqual(TAMANHO_MINIMO_SENHA);
      expect(senha, senha).toBe(senha.toLowerCase());
    }
  });

  it('senha razoável e fora da lista → aceita', () => {
    expect(politica.motivoDeRecusa('Cavalo-Bateria-Grampo-9')).toBeNull();
  });
});

describe('ehSenhaInutilizavel (marcador "!" do convite)', () => {
  it('o marcador é "!"', () => {
    expect(MARCADOR_SENHA_INUTILIZAVEL).toBe('!');
  });

  it('"!" e qualquer valor que começa com "!" são inutilizáveis', () => {
    expect(ehSenhaInutilizavel('!')).toBe(true);
    expect(ehSenhaInutilizavel('!convite-pendente')).toBe(true);
  });

  it('hash Argon2id não é inutilizável', () => {
    expect(ehSenhaInutilizavel('$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA')).toBe(false);
  });

  it('"!" fora da primeira posição não conta', () => {
    expect(ehSenhaInutilizavel('a!')).toBe(false);
    expect(ehSenhaInutilizavel('')).toBe(false);
  });
});
