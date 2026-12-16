import { Arvore, type NoComNivel as NoComNivelDaArvore, type NoDeArvore } from '../arvore/arvore.js';
import type { FuncaoDaCategoria } from './funcao-da-categoria.js';
import type { CodigoDeNatureza } from './natureza.js';

/** O que as regras do plano de contas da empresa olham de cada categoria (S3.5). */
export interface NoDaCategoria extends NoDeArvore {
  readonly natureza: CodigoDeNatureza;
  readonly analitica: boolean;
  readonly linhaDreId: string | null;
  readonly funcao: FuncaoDaCategoria | null;
}

/** Uma categoria e o nível dela na árvore (raiz = 1). */
export type NoComNivel<N extends NoDaCategoria> = NoComNivelDaArvore<N>;

/**
 * A árvore de categorias da empresa, imutável (S3.5): a `Arvore` genérica (S3.7) mais a busca pela
 * função. As regras da categoria conferem a árvore já com a proposta (`comProposta`).
 */
export class ArvoreDeCategorias<N extends NoDaCategoria = NoDaCategoria> {
  private constructor(private readonly arvore: Arvore<N>) {}

  static de<T extends NoDaCategoria>(nos: readonly T[]): ArvoreDeCategorias<T> {
    return new ArvoreDeCategorias(Arvore.de(nos));
  }

  no(id: string): N | undefined {
    return this.arvore.no(id);
  }

  /** Irmãs por código. */
  filhasDe(id: string): readonly N[] {
    return this.arvore.filhasDe(id);
  }

  temFilhas(id: string): boolean {
    return this.arvore.temFilhas(id);
  }

  temFilhaAtiva(id: string): boolean {
    return this.arvore.temFilhaAtiva(id);
  }

  /** Outra categoria (ativa ou inativa) já usa o código. */
  codigoEmUso(codigo: string, exceto: string): boolean {
    return this.arvore.codigoEmUso(codigo, exceto);
  }

  /** A categoria com essa função, se houver. */
  comFuncao(funcao: FuncaoDaCategoria): N | undefined {
    return this.arvore.encontrar((no) => no.funcao === funcao);
  }

  /** A árvore com a categoria trocada (mesmo id) ou acrescentada (id novo). */
  comProposta(proposta: N): ArvoreDeCategorias<N> {
    return new ArvoreDeCategorias(this.arvore.comProposta(proposta));
  }

  /** Subindo pelos pais, volta à própria categoria (inclui ser pai de si). */
  temCiclo(id: string): boolean {
    return this.arvore.temCiclo(id);
  }

  /** Raiz = 1. `null` se a categoria não existe ou não chega a uma raiz (ciclo). */
  nivelDe(id: string): number | null {
    return this.arvore.nivelDe(id);
  }

  /** Quantos níveis há abaixo da categoria (folha = 0). */
  profundidadeMaximaDaSubarvore(id: string): number {
    return this.arvore.profundidadeMaximaDaSubarvore(id);
  }

  /** Raízes por código, cada uma seguida das descendentes (irmãs por código), com o nível. */
  emPreOrdem(): NoComNivel<N>[] {
    return this.arvore.emPreOrdem();
  }
}
