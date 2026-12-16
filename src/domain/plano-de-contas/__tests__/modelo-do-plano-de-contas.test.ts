import { describe, expect, it } from 'vitest';
import type {
  CategoriaDoModelo,
  EntradaDoModelo,
  LinhaDoModelo,
  ProblemaDoModelo,
} from '../entrada-do-modelo.js';
import { FUNCOES_DE_CATEGORIA, naturezaExigidaPela } from '../funcao-da-categoria.js';
import { LIMITE_DE_PROBLEMAS, ModeloDoPlanoDeContas } from '../modelo-do-plano-de-contas.js';
import { Natureza, NATUREZAS } from '../natureza.js';
import { PROFUNDIDADE_MAXIMA_RECUSADA } from '../regras/profundidade-excedida.regra.js';

const linha = (codigo: string, ordem: number, extra: Partial<LinhaDoModelo> = {}): LinhaDoModelo => ({
  codigo,
  nome: `Linha ${codigo}`,
  ordem,
  tipo: 'soma',
  sinal: 'positivo',
  ...extra,
});

const categoria = (codigo: string, extra: Partial<CategoriaDoModelo> = {}): CategoriaDoModelo => ({
  codigo,
  nome: `Categoria ${codigo}`,
  paiCodigo: null,
  natureza: 'receita',
  analitica: true,
  linhaDreCodigo: 'receita',
  funcao: null,
  ...extra,
});

/** As funções que o modelo pequeno não tem em `5.01` e `7.01`: uma analítica para cada (`5.<f>`/`7.<f>`). */
const FUNCOES_NA_BASE = new Set(['juros_pagos', 'emprestimo_intragrupo_concedido']);
const FUNCOES_EXTRAS: readonly CategoriaDoModelo[] = FUNCOES_DE_CATEGORIA.filter(
  (funcao) => !FUNCOES_NA_BASE.has(funcao),
).map((funcao) =>
  naturezaExigidaPela(funcao) === 'patrimonial'
    ? categoria(`7.${funcao}`, { paiCodigo: '7', natureza: 'patrimonial', linhaDreCodigo: null, funcao })
    : categoria(`5.${funcao}`, {
        paiCodigo: '5',
        natureza: 'financeira',
        linhaDreCodigo: 'financeiro',
        funcao,
      }),
);

/** As categorias de função extra (código com `_`), para as asserções sobre o resto da árvore. */
const ehExtra = (codigo: string): boolean => codigo.includes('_');

/** Um modelo válido pequeno: receita, subtotal, financeira e patrimonial, com as 11 funções. */
function valido(): EntradaDoModelo {
  return {
    linhas: [
      linha('receita', 10),
      linha('resultado', 30, { tipo: 'subtotal', sinal: null }),
      linha('financeiro', 20, { sinal: 'misto' }),
    ],
    categorias: [
      categoria('1', { analitica: false, linhaDreCodigo: null }),
      categoria('1.01', { paiCodigo: '1' }),
      categoria('5', { natureza: 'financeira', analitica: false, linhaDreCodigo: null }),
      categoria('5.01', {
        paiCodigo: '5',
        natureza: 'financeira',
        linhaDreCodigo: 'financeiro',
        funcao: 'juros_pagos',
      }),
      categoria('7', { natureza: 'patrimonial', analitica: false, linhaDreCodigo: null }),
      categoria('7.01', {
        paiCodigo: '7',
        natureza: 'patrimonial',
        linhaDreCodigo: null,
        funcao: 'emprestimo_intragrupo_concedido',
      }),
      ...FUNCOES_EXTRAS,
    ],
  };
}

function problemas(entrada: EntradaDoModelo): readonly ProblemaDoModelo[] {
  const resultado = ModeloDoPlanoDeContas.validar(entrada);
  if (resultado.valido) return [];
  return resultado.problemas;
}

/**
 * O modelo válido com mais categorias. A categoria extra que tinha a função de uma acrescentada sai
 * (a função passa para a nova), para cada caso apontar só a regra que testa.
 */
function comCategorias(...categorias: CategoriaDoModelo[]): EntradaDoModelo {
  const base = valido();
  const funcoes = new Set(categorias.map((c) => c.funcao));
  const mantidas = base.categorias.filter((c) => !ehExtra(c.codigo) || !funcoes.has(c.funcao));
  return { linhas: base.linhas, categorias: [...mantidas, ...categorias] };
}

/** Cadeia de sintéticas `p0` (raiz) … `p<n-1>` (a `n-1` níveis da raiz), de natureza receita. */
function cadeia(total: number): CategoriaDoModelo[] {
  return Array.from({ length: total }, (_, nivel) =>
    categoria(`p${String(nivel)}`, {
      paiCodigo: nivel === 0 ? null : `p${String(nivel - 1)}`,
      analitica: false,
      linhaDreCodigo: null,
    }),
  );
}

describe('Natureza', () => {
  it('só a patrimonial dispensa linha da DRE', () => {
    expect(NATUREZAS.filter((codigo) => !Natureza.de(codigo).exigeLinhaDre())).toEqual(['patrimonial']);
  });
});

describe('Funções da categoria (D44)', () => {
  it('são 11, todas financeiras salvo o principal do empréstimo intragrupo (patrimonial)', () => {
    expect(FUNCOES_DE_CATEGORIA).toHaveLength(11);
    const patrimoniais = FUNCOES_DE_CATEGORIA.filter((f) => naturezaExigidaPela(f) === 'patrimonial');
    expect(patrimoniais).toEqual(['emprestimo_intragrupo_concedido', 'emprestimo_intragrupo_tomado']);
    const outras = FUNCOES_DE_CATEGORIA.filter((f) => naturezaExigidaPela(f) !== 'patrimonial');
    expect(outras.every((f) => naturezaExigidaPela(f) === 'financeira')).toBe(true);
  });
});

describe('ModeloDoPlanoDeContas.validar (D44)', () => {
  it('aceita o modelo válido e o ordena: linhas por ordem, categorias por código', () => {
    const resultado = ModeloDoPlanoDeContas.validar(valido());
    if (!resultado.valido) throw new Error('deveria ser válido');
    const { modelo } = resultado;
    expect(modelo.linhas().map((l) => l.codigo)).toEqual(['receita', 'financeiro', 'resultado']);
    const codigos = modelo.categorias().map((c) => c.codigo);
    expect(codigos.filter((c) => !ehExtra(c))).toEqual(['1', '1.01', '5', '5.01', '7', '7.01']);
    expect(codigos).toEqual([...codigos].sort());
    expect(modelo.resumo()).toEqual({ totalLinhas: 3, totalCategorias: 6 + FUNCOES_EXTRAS.length });
  });

  it('codigo_repetido: entre linhas e entre categorias, cada código uma vez', () => {
    const base = valido();
    const entrada = {
      linhas: [...base.linhas, linha('receita', 40), linha('receita', 50)],
      categorias: [...base.categorias, categoria('1.01', { paiCodigo: '1' })],
    };
    expect(problemas(entrada)).toEqual([
      { regra: 'codigo_repetido', codigo: 'receita' },
      { regra: 'codigo_repetido', codigo: '1.01' },
    ]);
  });

  it('linha e categoria com o mesmo código não conflitam', () => {
    expect(problemas(comCategorias(categoria('receita')))).toEqual([]);
  });

  it('ordem_repetida: aponta a linha que repete a ordem', () => {
    const base = valido();
    expect(problemas({ ...base, linhas: [...base.linhas, linha('outra', 10)] })).toEqual([
      { regra: 'ordem_repetida', codigo: 'outra' },
    ]);
  });

  it('pai_inexistente', () => {
    expect(problemas(comCategorias(categoria('9.01', { paiCodigo: '9' })))).toEqual([
      { regra: 'pai_inexistente', codigo: '9.01' },
    ]);
  });

  it('pai_analitico', () => {
    expect(problemas(comCategorias(categoria('1.01.01', { paiCodigo: '1.01' })))).toEqual([
      { regra: 'pai_analitico', codigo: '1.01.01' },
    ]);
  });

  it('natureza_diferente_do_pai', () => {
    const filha = categoria('1.02', { paiCodigo: '1', natureza: 'despesa' });
    expect(problemas(comCategorias(filha))).toEqual([{ regra: 'natureza_diferente_do_pai', codigo: '1.02' }]);
  });

  it('ciclo: aponta cada categoria do ciclo, não quem só desce até ele', () => {
    const sintetica = { analitica: false, linhaDreCodigo: null };
    const entrada = comCategorias(
      categoria('A', { ...sintetica, paiCodigo: 'B' }),
      categoria('B', { ...sintetica, paiCodigo: 'C' }),
      categoria('C', { ...sintetica, paiCodigo: 'B' }),
    );
    expect(problemas(entrada)).toEqual([
      { regra: 'ciclo', codigo: 'B' },
      { regra: 'ciclo', codigo: 'C' },
    ]);
  });

  it('ciclo: categoria pai de si mesma', () => {
    const entrada = comCategorias(categoria('X', { analitica: false, linhaDreCodigo: null, paiCodigo: 'X' }));
    expect(problemas(entrada)).toEqual([{ regra: 'ciclo', codigo: 'X' }]);
  });

  it('linha_inexistente', () => {
    expect(problemas(comCategorias(categoria('1.02', { paiCodigo: '1', linhaDreCodigo: 'nao_ha' })))).toEqual(
      [{ regra: 'linha_inexistente', codigo: '1.02' }],
    );
  });

  it('linha_nao_soma: a categoria aponta um subtotal', () => {
    expect(
      problemas(comCategorias(categoria('1.02', { paiCodigo: '1', linhaDreCodigo: 'resultado' }))),
    ).toEqual([{ regra: 'linha_nao_soma', codigo: '1.02' }]);
  });

  it('linha_dre_obrigatoria: analítica não patrimonial sem linha', () => {
    expect(problemas(comCategorias(categoria('1.02', { paiCodigo: '1', linhaDreCodigo: null })))).toEqual([
      { regra: 'linha_dre_obrigatoria', codigo: '1.02' },
    ]);
  });

  it('linha_dre_proibida: sintética com linha', () => {
    expect(problemas(comCategorias(categoria('2', { analitica: false })))).toEqual([
      { regra: 'linha_dre_proibida', codigo: '2' },
    ]);
  });

  it('linha_dre_proibida: patrimonial com linha', () => {
    const patrimonial = categoria('7.02', { paiCodigo: '7', natureza: 'patrimonial' });
    expect(problemas(comCategorias(patrimonial))).toEqual([{ regra: 'linha_dre_proibida', codigo: '7.02' }]);
  });

  it('patrimonial analítica sem linha é aceita', () => {
    const patrimonial = categoria('7.02', { paiCodigo: '7', natureza: 'patrimonial', linhaDreCodigo: null });
    expect(problemas(comCategorias(patrimonial))).toEqual([]);
  });

  it('funcao_repetida: aponta a que repete a função', () => {
    const repetida = categoria('5.02', {
      paiCodigo: '5',
      natureza: 'financeira',
      linhaDreCodigo: 'financeiro',
      funcao: 'juros_pagos',
    });
    expect(problemas(comCategorias(repetida))).toEqual([{ regra: 'funcao_repetida', codigo: '5.02' }]);
  });

  it('funcao_em_sintetica', () => {
    const sintetica = categoria('6', {
      natureza: 'financeira',
      analitica: false,
      linhaDreCodigo: null,
      funcao: 'taxa_provedor',
    });
    expect(problemas(comCategorias(sintetica))).toEqual([{ regra: 'funcao_em_sintetica', codigo: '6' }]);
  });

  it('funcao_natureza_incompativel: juros em despesa e empréstimo intragrupo em financeira', () => {
    const entrada = comCategorias(
      categoria('4', { natureza: 'despesa', linhaDreCodigo: 'financeiro', funcao: 'multa_paga' }),
      categoria('5.03', {
        paiCodigo: '5',
        natureza: 'financeira',
        linhaDreCodigo: 'financeiro',
        funcao: 'emprestimo_intragrupo_tomado',
      }),
    );
    expect(problemas(entrada)).toEqual([
      { regra: 'funcao_natureza_incompativel', codigo: '4' },
      { regra: 'funcao_natureza_incompativel', codigo: '5.03' },
    ]);
  });

  it('profundidade_excedida: a 98 níveis da raiz passa; a 99 é recusada (teto do gatilho arvore_tem_ciclo)', () => {
    expect(problemas(comCategorias(...cadeia(PROFUNDIDADE_MAXIMA_RECUSADA)))).toEqual([]);
    expect(problemas(comCategorias(...cadeia(PROFUNDIDADE_MAXIMA_RECUSADA + 2)))).toEqual([
      { regra: 'profundidade_excedida', codigo: `p${String(PROFUNDIDADE_MAXIMA_RECUSADA)}` },
      { regra: 'profundidade_excedida', codigo: `p${String(PROFUNDIDADE_MAXIMA_RECUSADA + 1)}` },
    ]);
  });

  it('profundidade_excedida: não aponta quem está num ciclo (a regra ciclo aponta)', () => {
    const sintetica = { analitica: false, linhaDreCodigo: null };
    const entrada = comCategorias(
      categoria('A', { ...sintetica, paiCodigo: 'B' }),
      categoria('B', { ...sintetica, paiCodigo: 'A' }),
    );
    expect(problemas(entrada).map((p) => p.regra)).toEqual(['ciclo', 'ciclo']);
  });

  it('linha_soma_ausente: DRE só com subtotais (problema do modelo inteiro, codigo null)', () => {
    const base = valido();
    const linhas = base.linhas.map((l) => ({ ...l, tipo: 'subtotal' as const, sinal: null }));
    const categorias = base.categorias.map((c) => ({ ...c, linhaDreCodigo: null }));
    expect(problemas({ linhas, categorias })).toContainEqual({ regra: 'linha_soma_ausente', codigo: null });
    expect(problemas({ linhas, categorias }).filter((p) => p.regra === 'linha_soma_ausente')).toHaveLength(1);
  });

  it('funcao_ausente: um problema por função que falta, com o nome da função', () => {
    const base = valido();
    const semFuncoes = base.categorias.map((c) =>
      c.funcao === 'taxa_provedor' || c.funcao === 'juros_pagos' ? { ...c, funcao: null } : c,
    );
    expect(problemas({ ...base, categorias: semFuncoes })).toEqual([
      { regra: 'funcao_ausente', codigo: 'juros_pagos' },
      { regra: 'funcao_ausente', codigo: 'taxa_provedor' },
    ]);
  });

  it('devolve todos os problemas, até o teto', () => {
    const orfas = Array.from({ length: LIMITE_DE_PROBLEMAS + 20 }, (_, i) =>
      categoria(`o${String(i)}`, { paiCodigo: 'nao_ha' }),
    );
    expect(problemas(comCategorias(...orfas))).toHaveLength(LIMITE_DE_PROBLEMAS);
  });
});

describe('ModeloDoPlanoDeContas: versão e ordem de gravação', () => {
  function modelo(entrada: EntradaDoModelo): ModeloDoPlanoDeContas {
    const resultado = ModeloDoPlanoDeContas.validar(entrada);
    if (!resultado.valido) throw new Error('deveria ser válido');
    return resultado.modelo;
  }

  it('a versão é o SHA-256 hex e não depende da ordem em que os itens chegam', () => {
    const base = valido();
    const embaralhado = { linhas: [...base.linhas].reverse(), categorias: [...base.categorias].reverse() };
    expect(modelo(base).versao()).toMatch(/^[0-9a-f]{64}$/);
    expect(modelo(embaralhado).versao()).toBe(modelo(base).versao());
    expect(ModeloDoPlanoDeContas.doGravado(base).versao()).toBe(modelo(base).versao());
  });

  it('qualquer campo muda a versão (inclusive a função)', () => {
    const base = valido();
    const semFuncao = {
      ...base,
      categorias: base.categorias.map((c) => (c.codigo === '5.01' ? { ...c, funcao: null } : c)),
    };
    const outroNome = { ...base, linhas: base.linhas.map((l, i) => (i === 0 ? { ...l, nome: 'Outro' } : l)) };
    expect(ModeloDoPlanoDeContas.doGravado(semFuncao).versao()).not.toBe(modelo(base).versao());
    expect(modelo(outroNome).versao()).not.toBe(modelo(base).versao());
  });

  it('ordem topológica: pais antes das filhas, por código no mesmo nível', () => {
    const base = valido();
    const entrada = {
      ...base,
      categorias: [
        categoria('1.01.01', { paiCodigo: '1.01', linhaDreCodigo: 'receita' }),
        ...base.categorias.map((c) =>
          c.codigo === '1.01' ? { ...c, analitica: false, linhaDreCodigo: null } : c,
        ),
      ],
    };
    const ordem = modelo(entrada)
      .categoriasEmOrdemTopologica()
      .map((c) => c.codigo);
    expect(ordem.filter((c) => !ehExtra(c))).toEqual(['1', '5', '7', '1.01', '5.01', '7.01', '1.01.01']);
    expect(ordem.indexOf('1.01.01')).toBe(ordem.length - 1);
  });

  it('ordem topológica com ciclo (só pelo doGravado): falha explicitamente em vez de girar sem fim', () => {
    const sintetica = { analitica: false, linhaDreCodigo: null };
    const entrada = comCategorias(
      categoria('A', { ...sintetica, paiCodigo: 'B' }),
      categoria('B', { ...sintetica, paiCodigo: 'A' }),
    );
    expect(() => ModeloDoPlanoDeContas.doGravado(entrada).categoriasEmOrdemTopologica()).toThrow(/Ciclo/);
  });
});
