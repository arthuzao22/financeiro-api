import type { CategoriaDoModelo } from '../../../domain/plano-de-contas/entrada-do-modelo.js';

/** Ids gerados antes de gravar, por código: categorias e linhas da DRE. */
export interface IdsPorCodigo {
  readonly categorias: ReadonlyMap<string, string>;
  readonly linhas: ReadonlyMap<string, string>;
}

/** A categoria com pai e linha da DRE já trocados pelos ids (o escalar, sem `connect`). */
export interface CategoriaParaGravar {
  readonly id: string;
  readonly codigo: string;
  readonly nome: string;
  readonly paiId: string | null;
  readonly natureza: string;
  readonly linhaDreId: string | null;
  readonly analitica: boolean;
  readonly funcao: string | null;
}

function idDe(ids: ReadonlyMap<string, string>, codigo: string | null): string | null {
  return codigo === null ? null : (ids.get(codigo) ?? null);
}

/** O id gerado para a categoria; sem ele, o mapa e a ordem de gravação divergiram (erro interno). */
function idObrigatorio(ids: ReadonlyMap<string, string>, codigo: string): string {
  const id = ids.get(codigo);
  if (id === undefined) throw new Error(`Categoria ${codigo} sem id gerado para gravar`);
  return id;
}

/** Usado ao gravar o modelo (S3.2) e ao copiá-lo para a empresa (S3.3). */
export function categoriaParaGravar(categoria: CategoriaDoModelo, ids: IdsPorCodigo): CategoriaParaGravar {
  return {
    id: idObrigatorio(ids.categorias, categoria.codigo),
    codigo: categoria.codigo,
    nome: categoria.nome,
    paiId: idDe(ids.categorias, categoria.paiCodigo),
    natureza: categoria.natureza,
    linhaDreId: idDe(ids.linhas, categoria.linhaDreCodigo),
    analitica: categoria.analitica,
    funcao: categoria.funcao,
  };
}
