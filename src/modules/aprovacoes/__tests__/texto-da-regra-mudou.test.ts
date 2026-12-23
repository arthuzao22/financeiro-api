import { describe, expect, it } from 'vitest';
import { ACOES_NA_REGRA } from '../eventos/eventos-de-aprovacoes.js';
import { textoDaRegraMudou } from '../eventos/texto-da-regra-mudou.js';

const NOME_MAXIMO = 100;

describe('textoDaRegraMudou', () => {
  it('cada ação tem o próprio título e o próprio corpo', () => {
    const textos = ACOES_NA_REGRA.map((acao) => textoDaRegraMudou(acao, 'Marketing'));
    expect(textos.map(({ titulo }) => titulo)).toEqual([
      'Regra de aprovação "Marketing" criada',
      'Regra de aprovação "Marketing" alterada',
      'Regra de aprovação "Marketing" ativada',
      'Regra de aprovação "Marketing" desativada',
    ]);
    expect(new Set(textos.map(({ corpo }) => corpo)).size).toBe(ACOES_NA_REGRA.length);
  });

  it('o nome entra numa linha só, sem invisível nem aspas duplas', () => {
    expect(textoDaRegraMudou('criada', ' Alçada\n\u202E "alta"\u2028 ').titulo).toBe(
      `Regra de aprovação "Alçada 'alta'" criada`,
    );
  });

  it('nome longo é cortado em 80 caracteres, sem partir um par substituto', () => {
    const { titulo } = textoDaRegraMudou('criada', '😀'.repeat(NOME_MAXIMO));
    expect(titulo).toBe(`Regra de aprovação "${'😀'.repeat(79)}…" criada`);
    expect(textoDaRegraMudou('criada', 'a'.repeat(80)).titulo).toContain(`"${'a'.repeat(80)}"`);
  });
});
