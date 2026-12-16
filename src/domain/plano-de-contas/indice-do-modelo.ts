import type { CategoriaDoModelo, EntradaDoModelo, LinhaDoModelo } from './entrada-do-modelo.js';

function porCodigo<T extends { readonly codigo: string }>(itens: readonly T[]): ReadonlyMap<string, T> {
  const mapa = new Map<string, T>();
  for (const item of itens) {
    if (!mapa.has(item.codigo)) mapa.set(item.codigo, item);
  }
  return mapa;
}

/** Linhas e categorias por código (a primeira ocorrência, se o código se repete). */
export class IndiceDoModelo {
  private constructor(
    private readonly linhas: ReadonlyMap<string, LinhaDoModelo>,
    private readonly categorias: ReadonlyMap<string, CategoriaDoModelo>,
  ) {}

  static de(entrada: EntradaDoModelo): IndiceDoModelo {
    return new IndiceDoModelo(porCodigo(entrada.linhas), porCodigo(entrada.categorias));
  }

  categoria(codigo: string): CategoriaDoModelo | undefined {
    return this.categorias.get(codigo);
  }

  /** O pai da categoria, quando existe no modelo. */
  paiDe(categoria: CategoriaDoModelo): CategoriaDoModelo | undefined {
    return categoria.paiCodigo === null ? undefined : this.categorias.get(categoria.paiCodigo);
  }

  /** A linha da DRE da categoria, quando existe no modelo. */
  linhaDe(categoria: CategoriaDoModelo): LinhaDoModelo | undefined {
    return categoria.linhaDreCodigo === null ? undefined : this.linhas.get(categoria.linhaDreCodigo);
  }

  get totalDeCategorias(): number {
    return this.categorias.size;
  }
}
