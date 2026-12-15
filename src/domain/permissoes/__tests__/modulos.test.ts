import { describe, expect, it } from 'vitest';
import { PERMISSOES, ehPermissao } from '../catalogo.js';
import {
  MODULOS,
  MODULOS_DA_PLATAFORMA,
  MODULOS_SEMPRE_ATIVOS,
  PERMISSOES_POR_MODULO,
  ehDaPlataforma,
  ehModulo,
  ehSempreAtivo,
  modulosDaPermissao,
  type Modulo,
} from '../modulos.js';
import { lerModulosDasPermissoes, lerModulosDoDocumento } from './tabelas-de-modulos.js';

/** Texto da coluna "Módulo" do `docs/02` §6.1 → códigos (D33). */
const ROTULOS: Readonly<Record<string, readonly Modulo[]>> = {
  núcleo: ['nucleo'],
  'pagar/receber': ['contas_a_pagar', 'contas_a_receber'],
  bancário: ['bancario'],
  aprovações: ['aprovacoes'],
  'fluxo / DRE': ['fluxo_de_caixa', 'dre'],
  relatórios: ['relatorios'],
  auditoria: ['auditoria'],
  fiscal: ['fiscal'],
  cobrança: ['cobranca'],
  'grupos (vínculo de grupo)': ['grupos'],
};

const ordenado = (lista: readonly string[]): string[] => [...lista].sort();

describe('MODULOS (docs/01 §4, D33)', () => {
  it('D33: os 13 códigos, na ordem do documento', () => {
    expect([...MODULOS]).toEqual([
      'nucleo',
      'contas_a_pagar',
      'contas_a_receber',
      'bancario',
      'fluxo_de_caixa',
      'dre',
      'grupos',
      'aprovacoes',
      'relatorios',
      'auditoria',
      'fiscal',
      'assinaturas',
      'cobranca',
    ]);
  });

  it('a tabela do docs/01 §4 tem uma linha por módulo, numerada na mesma ordem', () => {
    const doDocumento = lerModulosDoDocumento();
    expect(doDocumento.map((linha) => linha.numero)).toEqual(MODULOS.map((_, indice) => indice + 1));
  });

  it('sempre ativos = as linhas "Sempre ativo" do docs/01 §4', () => {
    const sempre = lerModulosDoDocumento().flatMap((linha, indice) =>
      linha.disponibilidade.startsWith('Sempre ativo') ? [MODULOS[indice]] : [],
    );
    expect(sempre).toEqual([...MODULOS_SEMPRE_ATIVOS]);
    expect([...MODULOS_SEMPRE_ATIVOS]).toEqual([
      'nucleo',
      'contas_a_pagar',
      'contas_a_receber',
      'relatorios',
      'auditoria',
    ]);
  });

  it('só da plataforma = a linha "Só a plataforma" do docs/01 §4 (assinaturas)', () => {
    const daPlataforma = lerModulosDoDocumento().flatMap((linha, indice) =>
      linha.disponibilidade.startsWith('Só a plataforma') ? [MODULOS[indice]] : [],
    );
    expect(daPlataforma).toEqual([...MODULOS_DA_PLATAFORMA]);
    expect([...MODULOS_DA_PLATAFORMA]).toEqual(['assinaturas']);
  });

  it('os demais são "Por plano"', () => {
    const porPlano = lerModulosDoDocumento().flatMap((linha, indice) =>
      linha.disponibilidade.startsWith('Por plano') ? [MODULOS[indice]] : [],
    );
    expect(porPlano).toEqual([
      'bancario',
      'fluxo_de_caixa',
      'dre',
      'grupos',
      'aprovacoes',
      'fiscal',
      'cobranca',
    ]);
  });

  it('ehModulo aceita só códigos do catálogo', () => {
    for (const modulo of MODULOS) expect(ehModulo(modulo)).toBe(true);
    const fora = ['', 'NUCLEO', 'titulos', 'contas-a-pagar', ' nucleo'];
    expect(fora.filter(ehModulo)).toEqual([]);
  });

  it('ehSempreAtivo e ehDaPlataforma', () => {
    expect(MODULOS.filter(ehSempreAtivo)).toEqual([...MODULOS_SEMPRE_ATIVOS]);
    expect(MODULOS.filter(ehDaPlataforma)).toEqual(['assinaturas']);
  });
});

describe('PERMISSOES_POR_MODULO (docs/02 §6.1, coluna Módulo)', () => {
  it('a tabela do documento cita todas as permissões do catálogo', () => {
    const citadas = lerModulosDasPermissoes().flatMap((linha) => linha.permissoes);
    expect(ordenado(citadas)).toEqual(ordenado(PERMISSOES));
  });

  it('cada linha: os módulos das permissões juntos são exatamente os da coluna Módulo', () => {
    for (const linha of lerModulosDasPermissoes()) {
      const esperados = ROTULOS[linha.modulo];
      expect(esperados, `rótulo sem código: ${linha.modulo}`).toBeDefined();
      const doCodigo = new Set(linha.permissoes.filter(ehPermissao).flatMap(modulosDaPermissao));
      expect(ordenado([...doCodigo]), linha.modulo).toEqual(ordenado(esperados ?? []));
    }
  });

  it('cada permissão está em ao menos um módulo, e só nos da sua linha', () => {
    for (const linha of lerModulosDasPermissoes()) {
      expect(linha.permissoes.every(ehPermissao), linha.modulo).toBe(true);
      for (const permissao of linha.permissoes.filter(ehPermissao)) {
        const daPermissao = modulosDaPermissao(permissao);
        expect(daPermissao.length, permissao).toBeGreaterThan(0);
        expect(ROTULOS[linha.modulo]).toEqual(expect.arrayContaining(daPermissao));
      }
    }
  });

  it('títulos, baixas e recorrências valem em contas a pagar e em contas a receber', () => {
    for (const permissao of ['titulos.ver', 'baixas.registrar', 'recorrencias.gerenciar'] as const) {
      expect(modulosDaPermissao(permissao)).toEqual(['contas_a_pagar', 'contas_a_receber']);
    }
  });

  it('fluxo.ver só no fluxo, dre.ver só na DRE e dashboard.ver nos dois', () => {
    expect(modulosDaPermissao('fluxo.ver')).toEqual(['fluxo_de_caixa']);
    expect(modulosDaPermissao('dre.ver')).toEqual(['dre']);
    expect(modulosDaPermissao('dashboard.ver')).toEqual(['fluxo_de_caixa', 'dre']);
  });

  it('as permissões de grupo são do módulo grupos', () => {
    expect([...PERMISSOES_POR_MODULO.grupos]).toEqual(['grupo.consolidado.ver', 'grupo.intragrupo.operar']);
    expect(modulosDaPermissao('grupo.consolidado.ver')).toEqual(['grupos']);
  });

  it('assinaturas não tem permissão de empresa', () => {
    expect(PERMISSOES_POR_MODULO.assinaturas).toEqual([]);
  });

  it('o mapa tem uma entrada por módulo e só permissões do catálogo, sem repetição', () => {
    expect(Object.keys(PERMISSOES_POR_MODULO)).toEqual([...MODULOS]);
    for (const modulo of MODULOS) {
      const lista = PERMISSOES_POR_MODULO[modulo];
      expect(new Set(lista).size, modulo).toBe(lista.length);
      for (const permissao of lista) expect(PERMISSOES).toContain(permissao);
    }
  });

  it('é imutável', () => {
    expect(Object.isFrozen(MODULOS)).toBe(true);
    expect(Object.isFrozen(PERMISSOES_POR_MODULO)).toBe(true);
    expect(Object.isFrozen(PERMISSOES_POR_MODULO.nucleo)).toBe(true);
    expect(Object.isFrozen(MODULOS_SEMPRE_ATIVOS)).toBe(true);
  });
});
