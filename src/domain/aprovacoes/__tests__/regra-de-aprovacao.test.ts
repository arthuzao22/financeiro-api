import { describe, expect, it } from 'vitest';
import type { DadosDoNivel } from '../nivel.js';
import { centavos, nivelDe, nivelDoPapel, pessoa, recusaDe, regra } from './apoio.js';

const recusa = (motivo: string): readonly unknown[] => [422, 'regra_de_aprovacao_invalida', { motivo }];

describe('montarRegra: faixa de valor (RN-09)', () => {
  it('C19: mínimo 500000 e máximo 499999 → recusa', () => {
    const montar = (): unknown => regra({ valorMinimo: centavos(500000), valorMaximo: centavos(499999) });
    expect(recusaDe(montar)).toEqual(recusa('valor_minimo_maior_que_maximo'));
  });

  it.each([
    [500000, 500000],
    [null, 1],
    [500000, null],
  ])('C19: mínimo %s e máximo %s → aceita', (minimo, maximo) => {
    const valorMinimo = minimo === null ? null : centavos(minimo);
    const valorMaximo = maximo === null ? null : centavos(maximo);
    expect(regra({ valorMinimo, valorMaximo })).toMatchObject({ valorMinimo, valorMaximo });
  });
});

describe('montarRegra: níveis (RN-08, RN-09)', () => {
  it.each<[string, string, DadosDoNivel[]]>([
    ['C40: zero níveis', 'niveis_vazios', []],
    ['C40: mínimo 3 com 2 pessoas', 'minimo_maior_que_pessoas', [nivelDe(1, ['ana', 'bia'], 3)]],
    ['C40: mínimo 0', 'minimo_invalido', [nivelDe(1, ['ana'], 0)]],
    ['C40: mínimo negativo', 'minimo_invalido', [nivelDe(1, ['ana'], -1)]],
    ['C40: mínimo fracionado', 'minimo_invalido', [nivelDe(1, ['ana', 'bia'], 1.5)]],
    ['C40: mínimo 0 no papel', 'minimo_invalido', [nivelDoPapel(1, 0)]],
    [
      'C40: pessoas e papel juntos',
      'pessoas_e_papel_juntos',
      [{ ...nivelDe(1, ['ana']), papel: 'aprovador' }],
    ],
    ['C40: nenhum aprovador', 'nenhum_aprovador', [nivelDe(1, [])]],
    ['C40: pessoa repetida', 'pessoa_repetida', [nivelDe(1, ['ana', 'ana'], 2)]],
    ['ordem começa em 2', 'ordem_nao_contigua', [nivelDe(2, ['ana'])]],
    ['ordem começa em 0', 'ordem_nao_contigua', [nivelDe(0, ['ana']), nivelDe(1, ['bia'])]],
    ['ordem com buraco', 'ordem_nao_contigua', [nivelDe(1, ['ana']), nivelDe(3, ['bia'])]],
    ['ordem repetida', 'ordem_nao_contigua', [nivelDe(1, ['ana']), nivelDe(1, ['bia'])]],
    ['defeito só no 2º nível', 'nenhum_aprovador', [nivelDe(1, ['ana']), nivelDe(2, [])]],
  ])('%s → 422 %s', (_caso, motivo, niveis) => {
    expect(recusaDe(() => regra({ niveis }))).toEqual(recusa(motivo));
  });

  it('níveis fora de ordem na lista saem em ordem crescente', () => {
    const montada = regra({ niveis: [nivelDe(2, ['bia']), nivelDoPapel(3), nivelDe(1, ['ana'])] });
    expect(montada.niveis.map((nivel) => nivel.ordem)).toEqual([1, 2, 3]);
  });

  it('papel não limita o mínimo: quantas pessoas o têm só se sabe na hora', () => {
    expect(regra({ niveis: [nivelDoPapel(1, 5)] }).niveis[0]?.aprovacoesMinimas).toBe(5);
  });
});

describe('Nivel', () => {
  const [nomeado] = regra({ niveis: [nivelDe(1, ['ana', 'bia'], 2)] }).niveis;
  const [doPapel] = regra({ niveis: [nivelDoPapel(1)] }).niveis;

  it('inclui: pessoa nomeada em qualquer papel; ou qualquer pessoa do papel', () => {
    expect(nomeado?.inclui(pessoa('ana', 'financeiro'))).toBe(true);
    expect(nomeado?.inclui(pessoa('davi'))).toBe(false);
    expect(doPapel?.inclui(pessoa('davi'))).toBe(true);
    expect(doPapel?.inclui(pessoa('davi', 'admin_empresa'))).toBe(false);
  });

  it('faltam e atingido: 2 exigidas; além do mínimo não fica negativo', () => {
    expect([0, 1, 2, 3].map((aprovacoes) => nomeado?.faltam(aprovacoes))).toEqual([2, 1, 0, 0]);
    expect([1, 2, 3].map((aprovacoes) => nomeado?.atingido(aprovacoes))).toEqual([false, true, true]);
  });
});
