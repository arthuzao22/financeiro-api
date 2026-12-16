import { describe, expect, it } from 'vitest';
import { Arvore } from '../../arvore/arvore.js';
import { PROFUNDIDADE_MAXIMA_RECUSADA } from '../../arvore/profundidade-maxima.js';
import { ConferenciaDoCentroDeCusto, REGRAS_DO_CENTRO_DE_CUSTO } from '../conferencia-do-centro-de-custo.js';
import type { NoDoCentroDeCusto } from '../no-do-centro-de-custo.js';
import type { Recusa } from '../regra-do-centro-de-custo.js';

function no(id: string, paiId: string | null = null, ativo = true): NoDoCentroDeCusto {
  return { id, paiId, codigo: id, ativo };
}

/** Cadeia c1 → … → cN; `ultimoAtivo` decide a situação de cN. */
function cadeia(tamanho: number, ultimoAtivo = true): NoDoCentroDeCusto[] {
  return Array.from({ length: tamanho }, (_, i) =>
    no(`c${String(i + 1)}`, i === 0 ? null : `c${String(i)}`, i + 1 < tamanho || ultimoAtivo),
  );
}

// A (ativo) → A1 (ativo), A2 (inativo) ; B (inativo) → B1 (inativo) ; S (ativo, folha)
const BASE = [
  no('A'),
  no('A1', 'A'),
  no('A2', 'A', false),
  no('B', null, false),
  no('B1', 'B', false),
  no('S'),
];

const conferencia = new ConferenciaDoCentroDeCusto();

/** A primeira recusa da proposta sobre a árvore dada (padrão: BASE), já com a proposta. */
function conferir(proposta: NoDoCentroDeCusto, nos: readonly NoDoCentroDeCusto[] = BASE): Recusa | null {
  return conferencia.primeiraRecusa(proposta, Arvore.de(nos).comProposta(proposta));
}

function codigo(proposta: NoDoCentroDeCusto, nos?: readonly NoDoCentroDeCusto[]): string | null {
  return conferir(proposta, nos)?.codigo ?? null;
}

describe('ConferenciaDoCentroDeCusto (S3.7, D43 c, D49 b)', () => {
  it('as 5 regras, na ordem em que recusam', () => {
    expect(REGRAS_DO_CENTRO_DE_CUSTO.map((regra) => regra.constructor.name)).toEqual([
      'PaiInexistenteRegra',
      'CicloRegra',
      'ProfundidadeExcedidaRegra',
      'PaiInativoRegra',
      'ComFilhoAtivoRegra',
    ]);
    expect(Object.isFrozen(REGRAS_DO_CENTRO_DE_CUSTO)).toBe(true);
  });

  it.each([
    ['raiz nova ativa', no('N')],
    ['filho novo de pai ativo', no('N', 'A')],
    ['filho novo inativo de pai inativo', no('N', 'B', false)],
    ['mover para a raiz', no('A1')],
    ['mover sob outro ativo', no('A1', 'S')],
    ['mover inativo para baixo de inativo', no('A2', 'B', false)],
    ['desativar a folha', no('A1', 'A', false)],
    ['desativar pai só com filho inativo', no('B', null, false)],
    ['ativar a raiz inativa', no('B')],
  ])('aceita: %s', (_caso, proposta) => {
    expect(conferir(proposta)).toBeNull();
  });

  describe('1 · centro_custo_pai_inexistente', () => {
    it('recusa pai que não está na árvore da empresa (inclui id de outra empresa)', () => {
      expect(codigo(no('N', '019b0000-0000-7000-8000-0000000000ff'))).toBe('centro_custo_pai_inexistente');
    });

    it('vem antes de com_filho_ativo (desativar A movendo para pai inexistente)', () => {
      expect(codigo(no('A', 'fantasma', false))).toBe('centro_custo_pai_inexistente');
    });
  });

  describe('2 · centro_custo_ciclo', () => {
    it('recusa pai = si', () => {
      expect(codigo(no('S', 'S'))).toBe('centro_custo_ciclo');
    });

    it('recusa pai = descendente (A sob A1)', () => {
      expect(codigo(no('A', 'A1'))).toBe('centro_custo_ciclo');
    });

    it('vem antes de pai_inativo (A ativo sob o próprio filho inativo A2)', () => {
      expect(codigo(no('A', 'A2'))).toBe('centro_custo_ciclo');
    });
  });

  describe('3 · centro_custo_profundidade_excedida (a partir de 99 níveis abaixo da raiz)', () => {
    const limite = PROFUNDIDADE_MAXIMA_RECUSADA;

    it('aceita o nível 99 (98 abaixo da raiz) e recusa o nível 100', () => {
      const nos = cadeia(limite - 1);
      expect(codigo(no(`c${String(limite)}`, `c${String(limite - 1)}`), nos)).toBeNull();
      const cheia = cadeia(limite);
      expect(codigo(no('fundo', `c${String(limite)}`), cheia)).toBe('centro_custo_profundidade_excedida');
    });

    it('conta a subárvore de quem se move (S com 2 níveis abaixo, para o fim da cadeia)', () => {
      const nos = [...cadeia(limite - 2), no('S'), no('S1', 'S'), no('S2', 'S1')];
      expect(codigo(no('S', `c${String(limite - 3)}`), nos)).toBeNull();
      expect(codigo(no('S', `c${String(limite - 2)}`), nos)).toBe('centro_custo_profundidade_excedida');
    });

    it('vem antes de pai_inativo (filho ativo no nível 100 sob pai inativo)', () => {
      const nos = cadeia(limite, false);
      expect(codigo(no('fundo', `c${String(limite)}`), nos)).toBe('centro_custo_profundidade_excedida');
    });
  });

  describe('4 · centro_custo_pai_inativo (só para a proposta ativa)', () => {
    it.each([
      ['criar ativo sob pai inativo', no('N', 'B')],
      ['mover ativo para baixo de inativo', no('A1', 'B')],
      ['ativar com pai inativo', no('B1', 'B')],
    ])('recusa %s', (_caso, proposta) => {
      expect(codigo(proposta)).toBe('centro_custo_pai_inativo');
    });

    it('não olha a proposta inativa: desativar A sob B inativo cai em com_filho_ativo', () => {
      expect(codigo(no('A', 'B', false))).toBe('centro_custo_com_filho_ativo');
    });
  });

  describe('5 · centro_custo_com_filho_ativo (só para a proposta inativa)', () => {
    it('recusa desativar com filho ativo e diz quantos', () => {
      const nos = [...BASE, no('A3', 'A')];
      expect(conferir(no('A', null, false), nos)).toEqual({
        codigo: 'centro_custo_com_filho_ativo',
        detalhes: { filhosAtivos: 2 },
      });
    });

    it('conta só os filhos diretos ativos (neto ativo sob filho inativo não conta)', () => {
      const nos = [no('P'), no('P1', 'P', false), no('P11', 'P1')];
      expect(conferir(no('P', null, false), nos)).toBeNull();
    });
  });
});
