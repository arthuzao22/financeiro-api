import { describe, expect, it } from 'vitest';
import { ArvoreDeCategorias, type NoDaCategoria } from '../arvore-de-categorias.js';
import { ConferenciaDaCategoria, REGRAS_DA_CATEGORIA } from '../categoria/conferencia-da-categoria.js';
import type { LinhaParaConferir } from '../categoria/regra-da-categoria.js';

const LINHAS: ReadonlyMap<string, LinhaParaConferir> = new Map([
  ['L-desp', { tipo: 'soma', ativo: true }],
  ['L-fin', { tipo: 'soma', ativo: true }],
  ['L-sub', { tipo: 'subtotal', ativo: true }],
  ['L-off', { tipo: 'soma', ativo: false }],
]);

function no(id: string, extra: Partial<NoDaCategoria> = {}): NoDaCategoria {
  return {
    id,
    paiId: null,
    codigo: id,
    natureza: 'despesa',
    analitica: false,
    ativo: true,
    linhaDreId: null,
    funcao: null,
    ...extra,
  };
}

// D (sintética despesa) → D1 (analítica, L-desp); F (sintética financeira) → F1 (juros_pagos); X inativa
const BASE = [
  no('D'),
  no('D1', { paiId: 'D', analitica: true, linhaDreId: 'L-desp' }),
  no('F', { natureza: 'financeira' }),
  no('F1', {
    paiId: 'F',
    natureza: 'financeira',
    analitica: true,
    linhaDreId: 'L-fin',
    funcao: 'juros_pagos',
  }),
  no('X', { ativo: false }),
  no('P', { natureza: 'patrimonial' }),
];

const conferencia = new ConferenciaDaCategoria();

function recusa(proposta: NoDaCategoria, nos: readonly NoDaCategoria[] = BASE): string | null {
  const arvore = ArvoreDeCategorias.de(nos).comProposta(proposta);
  return conferencia.primeiraRecusa(proposta, { arvore, linhas: LINHAS });
}

const analitica = (extra: Partial<NoDaCategoria> = {}): NoDaCategoria =>
  no('nova', { paiId: 'D', analitica: true, linhaDreId: 'L-desp', ...extra });

/** Cadeia raiz → c1 → ... → c<n>, sintéticas. */
function cadeia(n: number): NoDaCategoria[] {
  return Array.from({ length: n + 1 }, (_, i) =>
    no(`c${String(i)}`, { paiId: i === 0 ? null : `c${String(i - 1)}` }),
  );
}

describe('ConferenciaDaCategoria (S3.5)', () => {
  it('são 16 regras', () => {
    expect(REGRAS_DA_CATEGORIA).toHaveLength(16);
  });

  it.each([
    ['analítica de despesa sob sintética, com linha soma ativa', analitica()],
    ['sintética na raiz sem linha', no('nova')],
    ['patrimonial analítica sem linha', no('nova', { paiId: 'P', natureza: 'patrimonial', analitica: true })],
    ['D47 a: despesa numa linha de outra natureza (livre)', analitica({ linhaDreId: 'L-fin' })],
    ['inativa sob pai inativo', no('nova', { paiId: 'X', ativo: false })],
    ['a própria F1 com a função, como está', BASE[3] ?? no('F1')],
  ])('aceita %s', (_caso, proposta) => {
    expect(recusa(proposta)).toBeNull();
  });

  it.each([
    ['categoria_pai_inexistente', analitica({ paiId: 'de-outra-empresa' })],
    ['categoria_pai_analitica', analitica({ paiId: 'D1' })],
    ['categoria_natureza_diferente_do_pai', analitica({ natureza: 'custo' })],
    ['categoria_pai_inativo', no('nova', { paiId: 'X' })],
    ['linha_dre_inexistente', analitica({ linhaDreId: 'L-outra' })],
    ['categoria_sem_linha_dre', analitica({ linhaDreId: null })],
    ['categoria_linha_dre_proibida', no('nova', { linhaDreId: 'L-desp' })],
    [
      'categoria_linha_dre_proibida',
      no('nova', { natureza: 'patrimonial', analitica: true, linhaDreId: 'L-desp' }),
    ],
    ['linha_dre_nao_soma', analitica({ linhaDreId: 'L-sub' })],
    ['linha_dre_inativa', analitica({ linhaDreId: 'L-off' })],
    ['categoria_funcao_em_sintetica', no('nova', { funcao: 'juros_pagos' })],
    ['categoria_funcao_natureza_incompativel', analitica({ funcao: 'juros_pagos' })],
  ])('recusa %s', (codigo, proposta) => {
    expect(recusa(proposta)).toBe(codigo);
  });

  it('categoria_ciclo: D movida para baixo da própria filha', () => {
    expect(recusa(no('D', { paiId: 'D1' }))).toBe('categoria_pai_analitica');
    const comNeta = [...BASE, no('D2', { paiId: 'D' })];
    expect(recusa(no('D', { paiId: 'D2' }), comNeta)).toBe('categoria_ciclo');
  });

  it('categoria_profundidade_excedida a partir de 99 níveis abaixo da raiz (inclui a subárvore movida)', () => {
    const nos = cadeia(97);
    expect(recusa(no('n98', { paiId: 'c97' }), nos)).toBeNull();
    expect(recusa(no('n99', { paiId: 'c98' }), [...nos, no('c98', { paiId: 'c97' })])).toBe(
      'categoria_profundidade_excedida',
    );
    const subarvore = [...nos, no('s'), no('s1', { paiId: 's' })];
    expect(recusa(no('s', { paiId: 'c97' }), subarvore)).toBe('categoria_profundidade_excedida');
  });

  it('categoria_com_filhas: com filhas não vira analítica nem muda de natureza', () => {
    expect(recusa(no('D', { analitica: true, linhaDreId: 'L-desp' }))).toBe('categoria_com_filhas');
    expect(recusa(no('D', { natureza: 'custo' }))).toBe('categoria_com_filhas');
  });

  it('categoria_com_filha_ativa e categoria_funcao_exige_ativa ao desativar', () => {
    expect(recusa(no('D', { ativo: false }))).toBe('categoria_com_filha_ativa');
    const f1 = BASE[3] ?? no('F1');
    expect(recusa({ ...f1, ativo: false })).toBe('categoria_funcao_exige_ativa');
    expect(recusa({ ...(BASE[1] ?? no('D1')), ativo: false })).toBeNull();
  });

  it('a primeira recusa vence (ordem da lista): pai inexistente antes de linha inexistente', () => {
    expect(recusa(analitica({ paiId: 'x', linhaDreId: 'y' }))).toBe('categoria_pai_inexistente');
  });
});
