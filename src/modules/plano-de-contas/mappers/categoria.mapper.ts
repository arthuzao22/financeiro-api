import type { FuncaoDaCategoria } from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import type { CodigoDeNatureza } from '../../../domain/plano-de-contas/natureza.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { DadosDaCategoria } from '../repositories/categorias.repository.js';

/** Ações que o painel mostra para a categoria. */
export const ACOES_DA_CATEGORIA = ['alterar', 'mover', 'desativar', 'ativar', 'atribuir_funcao'] as const;
export type AcaoDaCategoria = (typeof ACOES_DA_CATEGORIA)[number];

/** Permissão das escritas do plano de contas (`docs/02` §6.1). */
export const PERMISSAO_DO_PLANO = 'cadastros.gerenciar';

/** Uma categoria do plano de contas da empresa no painel. */
export interface CategoriaDto {
  readonly id: string;
  readonly codigo: string;
  readonly nome: string;
  readonly paiId: string | null;
  /** Raiz = 1. */
  readonly nivel: number;
  readonly natureza: CodigoDeNatureza;
  readonly analitica: boolean;
  readonly linhaDreId: string | null;
  readonly funcao: FuncaoDaCategoria | null;
  readonly ativo: boolean;
  readonly versao: number;
  /** Só pela situação; vazia sem `cadastros.gerenciar`. */
  readonly acoesPermitidas: readonly AcaoDaCategoria[];
}

function acoesDe(dados: DadosDaCategoria, ator: Ator): readonly AcaoDaCategoria[] {
  if (!ator.pode(PERMISSAO_DO_PLANO)) return [];
  if (!dados.ativo) return ['alterar', 'mover', 'ativar'];
  // Com função: desativar e receber outra função sempre dão 422 (D47 b); só a dona nova a tira daqui.
  if (dados.funcao !== null) return ['alterar', 'mover'];
  return dados.analitica
    ? ['alterar', 'mover', 'desativar', 'atribuir_funcao']
    : ['alterar', 'mover', 'desativar'];
}

/** Campo a campo, nunca a linha do banco. O nível vem da árvore (o service calcula). */
export class CategoriaMapper {
  paraDto(dados: DadosDaCategoria, nivel: number, ator: Ator): CategoriaDto {
    return {
      id: dados.id,
      codigo: dados.codigo,
      nome: dados.nome,
      paiId: dados.paiId,
      nivel,
      natureza: dados.natureza,
      analitica: dados.analitica,
      linhaDreId: dados.linhaDreId,
      funcao: dados.funcao,
      ativo: dados.ativo,
      versao: dados.versao,
      acoesPermitidas: acoesDe(dados, ator),
    };
  }
}
