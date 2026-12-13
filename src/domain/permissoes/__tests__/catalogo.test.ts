import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ehPapel,
  ehPapelDoGrupo,
  ehPermissao,
  ehPermissaoDaEmpresa,
  ehPermissaoDoGrupo,
  PAPEIS,
  PAPEIS_DO_GRUPO,
  PERMISSOES,
  PERMISSOES_DA_EMPRESA,
  PERMISSOES_DO_GRUPO,
  PERMISSOES_POR_PAPEL,
  PERMISSOES_POR_PAPEL_DO_GRUPO,
  permissoesDaEmpresa,
  permissoesDoGrupo,
} from '../catalogo.js';
import { lerTabelaDoDocumento } from './tabela-do-documento.js';

const MIGRATION_IDENTIDADE = new URL(
  '../../../../prisma/migrations/20261212180426_identidade/migration.sql',
  import.meta.url,
);

/** Valores do `CHECK (papel IN (...))` de uma constraint da migration de identidade. */
function papeisDoCheck(constraint: string): string[] {
  const sql = readFileSync(MIGRATION_IDENTIDADE, 'utf8');
  const achado = new RegExp(`${constraint}\\s+CHECK\\s*\\(\\s*papel\\s+IN\\s*\\(([^)]*)\\)`).exec(sql);
  if (achado === null) throw new Error(`migration sem a constraint ${constraint}`);
  return [...(achado[1] ?? '').matchAll(/'([^']+)'/g)].map((valor) => valor[1] ?? '');
}

const ordenar = (lista: readonly string[]): string[] => [...lista].sort();

describe('catálogo de permissões (docs/02 §6.1)', () => {
  const tabela = lerTabelaDoDocumento();

  it('não tem permissão repetida', () => {
    expect(new Set(PERMISSOES).size).toBe(PERMISSOES.length);
    expect(PERMISSOES).toEqual([...PERMISSOES_DA_EMPRESA, ...PERMISSOES_DO_GRUPO]);
  });

  it('permissões de empresa e de grupo são disjuntas', () => {
    const doGrupo = new Set<string>(PERMISSOES_DO_GRUPO);
    expect(PERMISSOES_DA_EMPRESA.filter((permissao) => doGrupo.has(permissao))).toEqual([]);
  });

  it('o catálogo é exatamente o conjunto de permissões citadas no §6.1', () => {
    expect(new Set(tabela.todas).size).toBe(tabela.todas.length);
    expect(ordenar(PERMISSOES)).toEqual(ordenar(tabela.todas));
  });

  it.each(PAPEIS)('papel %s tem exatamente a coluna do §6.1', (papel) => {
    expect(ordenar(PERMISSOES_POR_PAPEL[papel])).toEqual(ordenar(tabela.porPapel.get(papel) ?? []));
  });

  it('gestor_grupo tem exatamente as linhas "gestor do grupo" do §6.1', () => {
    expect(ordenar(PERMISSOES_POR_PAPEL_DO_GRUPO.gestor_grupo)).toEqual(ordenar(tabela.doGestorDeGrupo));
  });

  it('toda permissão de papel existe no catálogo e no escopo certo, sem repetição', () => {
    for (const papel of PAPEIS) {
      const lista = PERMISSOES_POR_PAPEL[papel];
      expect(new Set(lista).size, papel).toBe(lista.length);
      expect(lista.every(ehPermissaoDaEmpresa), papel).toBe(true);
    }
    for (const papel of PAPEIS_DO_GRUPO) {
      const lista = PERMISSOES_POR_PAPEL_DO_GRUPO[papel];
      expect(new Set(lista).size, papel).toBe(lista.length);
      expect(lista.every(ehPermissaoDoGrupo), papel).toBe(true);
    }
  });

  it('nenhum papel de empresa recebe permissão de grupo', () => {
    for (const papel of PAPEIS) {
      expect(
        PERMISSOES_POR_PAPEL[papel].some((permissao) => ehPermissaoDoGrupo(permissao)),
        papel,
      ).toBe(false);
    }
  });

  it('só admin_empresa e aprovador têm titulos.aprovar; operador não baixa nem estorna', () => {
    expect(PAPEIS.filter((papel) => PERMISSOES_POR_PAPEL[papel].includes('titulos.aprovar'))).toEqual([
      'admin_empresa',
      'aprovador',
    ]);
    expect(PERMISSOES_POR_PAPEL.operador).not.toContain('baixas.registrar');
    expect(PERMISSOES_POR_PAPEL.operador).not.toContain('baixas.estornar');
    expect(PERMISSOES_POR_PAPEL.aprovador).not.toContain('titulos.criar');
  });
});

describe('papéis x CHECK do banco', () => {
  it('PAPEIS é igual ao CHECK organizacao_usuarios_papel_ck da migration de identidade', () => {
    expect([...PAPEIS]).toEqual(papeisDoCheck('organizacao_usuarios_papel_ck'));
  });

  it('PAPEIS_DO_GRUPO é igual ao CHECK grupo_usuarios_papel_ck', () => {
    expect([...PAPEIS_DO_GRUPO]).toEqual(papeisDoCheck('grupo_usuarios_papel_ck'));
  });
});

describe('guardas de texto', () => {
  it('ehPermissao aceita empresa e grupo e recusa o resto', () => {
    expect(ehPermissao('baixas.registrar')).toBe(true);
    expect(ehPermissao('grupo.consolidado.ver')).toBe(true);
    for (const texto of ['titulos.baixar', '', 'BAIXAS.REGISTRAR', ' baixas.registrar', 'gestor_grupo']) {
      expect(ehPermissao(texto), texto).toBe(false);
    }
  });

  it('ehPermissaoDaEmpresa e ehPermissaoDoGrupo separam os escopos', () => {
    expect(ehPermissaoDaEmpresa('bancario.movimentar')).toBe(true);
    expect(ehPermissaoDaEmpresa('grupo.intragrupo.operar')).toBe(false);
    expect(ehPermissaoDoGrupo('grupo.intragrupo.operar')).toBe(true);
    expect(ehPermissaoDoGrupo('bancario.movimentar')).toBe(false);
    expect(ehPermissaoDoGrupo('inexistente')).toBe(false);
  });

  it('ehPapel aceita só os papéis de empresa', () => {
    for (const papel of PAPEIS) expect(ehPapel(papel)).toBe(true);
    for (const texto of ['gestor_grupo', 'sistema', 'admin', 'Admin_empresa', '']) {
      expect(ehPapel(texto), texto).toBe(false);
    }
  });

  it('ehPapelDoGrupo aceita só gestor_grupo', () => {
    expect(ehPapelDoGrupo('gestor_grupo')).toBe(true);
    for (const texto of ['admin_empresa', 'gestor', 'sistema', '']) {
      expect(ehPapelDoGrupo(texto), texto).toBe(false);
    }
  });
});

describe('leitura de extras e negadas do banco (falha fechada)', () => {
  it('permissoesDaEmpresa descarta texto desconhecido e permissão de grupo', () => {
    expect(
      permissoesDaEmpresa(['titulos.ver', 'titulos.baixar', 'grupo.consolidado.ver', '', 'baixas.estornar']),
    ).toEqual(['titulos.ver', 'baixas.estornar']);
  });

  it('permissoesDoGrupo descarta texto desconhecido e permissão de empresa', () => {
    expect(permissoesDoGrupo(['bancario.movimentar', 'grupo.intragrupo.operar', 'qualquer'])).toEqual([
      'grupo.intragrupo.operar',
    ]);
  });

  it('lista vazia devolve vazia', () => {
    expect(permissoesDaEmpresa([])).toEqual([]);
    expect(permissoesDoGrupo([])).toEqual([]);
  });
});

describe('catálogo congelado (Object.freeze)', () => {
  it('mutar PERMISSOES_POR_PAPEL.operador lança TypeError', () => {
    expect(() =>
      Reflect.apply(Array.prototype.push, PERMISSOES_POR_PAPEL.operador, ['baixas.registrar']),
    ).toThrow(TypeError);
    expect(PERMISSOES_POR_PAPEL.operador).not.toContain('baixas.registrar');
  });

  it('mutar PERMISSOES lança TypeError', () => {
    const acrescentar = (): void => {
      Reflect.apply(Array.prototype.push, PERMISSOES, ['inventada.qualquer']);
    };
    const remover = (): void => {
      Reflect.apply(Array.prototype.splice, PERMISSOES, [0, 1]);
    };
    expect(acrescentar).toThrow(TypeError);
    expect(remover).toThrow(TypeError);
    expect(PERMISSOES).not.toContain('inventada.qualquer');
  });

  it('o mapa de papéis e as demais listas estão congelados', () => {
    expect(Object.isFrozen(PERMISSOES_POR_PAPEL)).toBe(true);
    expect(Object.isFrozen(PERMISSOES_POR_PAPEL_DO_GRUPO)).toBe(true);
    for (const lista of [PERMISSOES_DA_EMPRESA, PERMISSOES_DO_GRUPO, PAPEIS, PAPEIS_DO_GRUPO]) {
      expect(Object.isFrozen(lista)).toBe(true);
    }
    for (const papel of PAPEIS) expect(Object.isFrozen(PERMISSOES_POR_PAPEL[papel]), papel).toBe(true);
    expect(Object.isFrozen(PERMISSOES_POR_PAPEL_DO_GRUPO.gestor_grupo)).toBe(true);
  });
});
