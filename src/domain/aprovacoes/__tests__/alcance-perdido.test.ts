import { describe, expect, it } from 'vitest';
import { Arvore, type NoDeArvore } from '../../arvore/arvore.js';
import { alcancePerdido, nosQueMudam, type MudancaDeLugar } from '../alcance-perdido.js';

const no = (id: string, paiId: string | null = null): NoDeArvore => ({ id, paiId, codigo: id, ativo: true });

/** marketing → eventos → (feiras, shows → palco); vendas; digital fica em marketing. */
const ANTES = Arvore.de([
  no('marketing'),
  no('vendas'),
  no('digital', 'marketing'),
  no('eventos', 'marketing'),
  no('feiras', 'eventos'),
  no('shows', 'eventos'),
  no('palco', 'shows'),
]);
const mover = (id: string, paiId: string | null): MudancaDeLugar => ({
  id,
  antes: ANTES,
  depois: ANTES.comProposta(no(id, paiId)),
});

describe('P-49 · alcance que a regra perde quando um nó muda de pai', () => {
  it('a regra no pai antigo perde o nó e todas as descendentes', () => {
    expect(alcancePerdido(['marketing'], mover('eventos', 'vendas')).sort()).toEqual([
      'eventos',
      'feiras',
      'palco',
      'shows',
    ]);
    expect(alcancePerdido(['marketing'], mover('palco', null))).toEqual(['palco']);
  });

  it('a descendente citada pela própria regra continua coberta, com as dela', () => {
    expect(alcancePerdido(['marketing', 'shows'], mover('eventos', 'vendas')).sort()).toEqual([
      'eventos',
      'feiras',
    ]);
  });

  it.each([
    ['regra sem ids', []],
    ['regra no próprio nó', ['eventos']],
    ['regra em outro ramo', ['digital']],
    ['regra que cobre os dois pais', ['marketing', 'vendas']],
    ['regra só no pai novo (ganha, não perde)', ['vendas']],
  ])('não perde nada: %s', (_caso, daRegra) => {
    expect(alcancePerdido(daRegra, mover('eventos', 'vendas'))).toEqual([]);
  });

  it('mudar de pai dentro do mesmo ramo não perde nada', () => {
    expect(alcancePerdido(['marketing'], mover('palco', 'digital'))).toEqual([]);
  });

  it('quem muda de lugar é o nó com todas as descendentes', () => {
    expect(nosQueMudam(mover('eventos', 'vendas')).sort()).toEqual(['eventos', 'feiras', 'palco', 'shows']);
    expect(nosQueMudam(mover('palco', null))).toEqual(['palco']);
  });
});
