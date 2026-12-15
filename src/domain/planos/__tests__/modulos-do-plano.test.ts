// S2.3 · módulos de um plano da plataforma (docs/04 P08).
import { describe, expect, it } from 'vitest';
import { ehContratavel, MODULOS_CONTRATAVEIS, naOrdemDoCatalogo } from '../../permissoes/modulos.js';
import { ModulosDoPlano } from '../modulos-do-plano.js';

describe('MODULOS_CONTRATAVEIS', () => {
  it('é o catálogo sem os sempre ativos e sem os da plataforma, na ordem do catálogo', () => {
    expect(MODULOS_CONTRATAVEIS).toEqual([
      'bancario',
      'fluxo_de_caixa',
      'dre',
      'grupos',
      'aprovacoes',
      'fiscal',
      'cobranca',
    ]);
  });

  it('ehContratavel: só os contratáveis', () => {
    expect(ehContratavel('dre')).toBe(true);
    expect(['nucleo', 'assinaturas', 'outro'].some(ehContratavel)).toBe(false);
  });

  it('naOrdemDoCatalogo tira repetição e ordena pelo catálogo', () => {
    expect(naOrdemDoCatalogo(['dre', 'bancario', 'dre'])).toEqual(['bancario', 'dre']);
  });
});

describe('ModulosDoPlano', () => {
  it('lista sem repetição e na ordem do catálogo', () => {
    expect(ModulosDoPlano.de(['cobranca', 'bancario', 'cobranca']).listar()).toEqual([
      'bancario',
      'cobranca',
    ]);
  });

  it('diferença: retirados e incluídos, cada um na ordem do catálogo', () => {
    const atual = ModulosDoPlano.de(['bancario', 'dre', 'fiscal']);
    const novo = ModulosDoPlano.de(['fiscal', 'cobranca', 'aprovacoes']);
    expect(atual.diferencaPara(novo)).toEqual({
      retirados: ['bancario', 'dre'],
      incluidos: ['aprovacoes', 'cobranca'],
    });
  });

  it('igual não depende da ordem; vazio é igual a vazio', () => {
    expect(ModulosDoPlano.de(['dre', 'bancario']).igual(ModulosDoPlano.de(['bancario', 'dre']))).toBe(true);
    expect(ModulosDoPlano.de([]).igual(ModulosDoPlano.de([]))).toBe(true);
    expect(ModulosDoPlano.de(['dre']).igual(ModulosDoPlano.de([]))).toBe(false);
  });
});
