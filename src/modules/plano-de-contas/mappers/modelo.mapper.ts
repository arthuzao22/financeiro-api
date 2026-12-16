import type {
  CategoriaDoModelo,
  LinhaDoModelo,
  SinalDeLinhaDre,
  TipoDeLinhaDre,
} from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import type { FuncaoDaCategoria } from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import type { ModeloDoPlanoDeContas } from '../../../domain/plano-de-contas/modelo-do-plano-de-contas.js';
import type { CodigoDeNatureza } from '../../../domain/plano-de-contas/natureza.js';

export interface LinhaDoModeloDto {
  readonly codigo: string;
  readonly nome: string;
  readonly ordem: number;
  readonly tipo: TipoDeLinhaDre;
  readonly sinal: SinalDeLinhaDre | null;
}

export interface CategoriaDoModeloDto {
  readonly codigo: string;
  readonly nome: string;
  readonly paiCodigo: string | null;
  readonly natureza: CodigoDeNatureza;
  readonly analitica: boolean;
  readonly linhaDreCodigo: string | null;
  readonly funcao: FuncaoDaCategoria | null;
}

/** O modelo Zanart no painel da plataforma: o mesmo formato que o PUT recebe. */
export interface ModeloDto {
  /** SHA-256 do conteúdo; volta no PUT (trava otimista). */
  readonly versao: string;
  /** Por ordem. */
  readonly linhas: readonly LinhaDoModeloDto[];
  /** Por código. */
  readonly categorias: readonly CategoriaDoModeloDto[];
}

function linhaDto(linha: LinhaDoModelo): LinhaDoModeloDto {
  return { codigo: linha.codigo, nome: linha.nome, ordem: linha.ordem, tipo: linha.tipo, sinal: linha.sinal };
}

function categoriaDto(categoria: CategoriaDoModelo): CategoriaDoModeloDto {
  return {
    codigo: categoria.codigo,
    nome: categoria.nome,
    paiCodigo: categoria.paiCodigo,
    natureza: categoria.natureza,
    analitica: categoria.analitica,
    linhaDreCodigo: categoria.linhaDreCodigo,
    funcao: categoria.funcao,
  };
}

/** Campo a campo. Só o admin da plataforma vê o modelo. */
export class ModeloMapper {
  paraDto(modelo: ModeloDoPlanoDeContas): ModeloDto {
    return {
      versao: modelo.versao(),
      linhas: modelo.linhas().map(linhaDto),
      categorias: modelo.categorias().map(categoriaDto),
    };
  }
}
