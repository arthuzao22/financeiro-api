import { createHash } from 'node:crypto';
import type {
  CategoriaDoModelo,
  EntradaDoModelo,
  LinhaDoModelo,
  ProblemaDoModelo,
} from './entrada-do-modelo.js';
import { IndiceDoModelo } from './indice-do-modelo.js';
import { REGRAS_DO_MODELO, type RegraDoModelo } from './regras-do-modelo.js';

/** Teto de problemas devolvidos (o modelo tem até 330 itens; o resto não ajuda quem corrige). */
export const LIMITE_DE_PROBLEMAS = 100;

/** O modelo validado, ou todos os problemas encontrados (até o teto). */
export type ValidacaoDoModelo =
  | { readonly valido: true; readonly modelo: ModeloDoPlanoDeContas }
  | { readonly valido: false; readonly problemas: readonly ProblemaDoModelo[] };

/** Contagens do modelo (auditoria e conferência). */
export interface ResumoDoModelo {
  readonly totalLinhas: number;
  readonly totalCategorias: number;
}

/** Ordem por código byte a byte (igual ao `COLLATE "C"`; os códigos são ASCII). */
function porCodigo(a: { readonly codigo: string }, b: { readonly codigo: string }): number {
  if (a.codigo === b.codigo) return 0;
  return a.codigo < b.codigo ? -1 : 1;
}

function linhaCanonica(linha: LinhaDoModelo): readonly unknown[] {
  return [linha.codigo, linha.nome, linha.ordem, linha.tipo, linha.sinal];
}

function categoriaCanonica(categoria: CategoriaDoModelo): readonly unknown[] {
  const { codigo, nome, paiCodigo, natureza, analitica, linhaDreCodigo, funcao } = categoria;
  return [codigo, nome, paiCodigo, natureza, analitica, linhaDreCodigo, funcao];
}

/** Ancestrais até a raiz, no máximo um por categoria do modelo; mais que isso é ciclo. */
function nivelNaArvore(categoria: CategoriaDoModelo, indice: IndiceDoModelo): number {
  let atual = categoria;
  for (let passo = 0; passo < indice.totalDeCategorias; passo += 1) {
    const pai = indice.paiDe(atual);
    if (pai === undefined) return passo;
    atual = pai;
  }
  throw new Error(`Ciclo na árvore do modelo a partir da categoria ${categoria.codigo}`);
}

/**
 * Modelo Zanart do plano de contas e da DRE (S3.2, D44): linhas da DRE e categorias, ligadas
 * pelo código. Imutável; as linhas ficam por ordem e as categorias por código. A `versao` é o
 * SHA-256 (hex) da forma canônica com todos os campos: muda com qualquer alteração de conteúdo e
 * serve de trava otimista do PUT (o modelo não tem coluna de versão).
 */
export class ModeloDoPlanoDeContas {
  private readonly linhasOrdenadas: readonly LinhaDoModelo[];
  private readonly categoriasOrdenadas: readonly CategoriaDoModelo[];

  private constructor(entrada: EntradaDoModelo) {
    this.linhasOrdenadas = Object.freeze([...entrada.linhas].sort((a, b) => a.ordem - b.ordem));
    this.categoriasOrdenadas = Object.freeze([...entrada.categorias].sort(porCodigo));
  }

  /** Confere todas as regras entre itens; inválido → os problemas, na ordem das regras. */
  static validar(
    entrada: EntradaDoModelo,
    regras: readonly RegraDoModelo[] = REGRAS_DO_MODELO,
  ): ValidacaoDoModelo {
    const indice = IndiceDoModelo.de(entrada);
    const problemas = regras.flatMap((regra) => regra.conferir(entrada, indice));
    if (problemas.length > 0) return { valido: false, problemas: problemas.slice(0, LIMITE_DE_PROBLEMAS) };
    return { valido: true, modelo: new ModeloDoPlanoDeContas(entrada) };
  }

  /** O modelo como está no banco (o gatilho e os CHECKs já conferiram a gravação). */
  static doGravado(entrada: EntradaDoModelo): ModeloDoPlanoDeContas {
    return new ModeloDoPlanoDeContas(entrada);
  }

  /** Linhas da DRE por ordem. */
  linhas(): readonly LinhaDoModelo[] {
    return this.linhasOrdenadas;
  }

  /** Categorias por código. */
  categorias(): readonly CategoriaDoModelo[] {
    return this.categoriasOrdenadas;
  }

  /**
   * Pais antes das filhas (raízes primeiro; no mesmo nível, por código): a ordem de inserir. A
   * subida é limitada ao total de categorias: passar disso é ciclo, que `validar` recusa e o banco
   * não guarda; se acontecer, falha aqui em vez de girar sem fim.
   */
  categoriasEmOrdemTopologica(): readonly CategoriaDoModelo[] {
    const indice = IndiceDoModelo.de({ linhas: [], categorias: this.categoriasOrdenadas });
    const niveis = new Map(
      this.categoriasOrdenadas.map((categoria) => [categoria.codigo, nivelNaArvore(categoria, indice)]),
    );
    const nivelDe = (categoria: CategoriaDoModelo): number => niveis.get(categoria.codigo) ?? 0;
    return [...this.categoriasOrdenadas].sort((a, b) => nivelDe(a) - nivelDe(b) || porCodigo(a, b));
  }

  versao(): string {
    const canonica = {
      linhas: this.linhasOrdenadas.map(linhaCanonica),
      categorias: this.categoriasOrdenadas.map(categoriaCanonica),
    };
    return createHash('sha256').update(JSON.stringify(canonica), 'utf8').digest('hex');
  }

  resumo(): ResumoDoModelo {
    return { totalLinhas: this.linhasOrdenadas.length, totalCategorias: this.categoriasOrdenadas.length };
  }
}
