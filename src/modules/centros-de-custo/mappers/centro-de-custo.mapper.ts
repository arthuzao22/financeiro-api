import type { Ator } from '../../../domain/permissoes/ator.js';
import type { DadosDoCentroDeCusto } from '../repositories/centros-de-custo.repository.js';

/** Ações que o painel mostra para o centro de custo. */
export const ACOES_DO_CENTRO_DE_CUSTO = ['alterar', 'mover', 'desativar', 'ativar'] as const;
export type AcaoDoCentroDeCusto = (typeof ACOES_DO_CENTRO_DE_CUSTO)[number];

/** Permissão das escritas de centros de custo (`docs/02` §6.1, D49 a). */
export const PERMISSAO_DOS_CENTROS = 'cadastros.gerenciar';

/** Um centro de custo da empresa no painel. */
export interface CentroDeCustoDto {
  readonly id: string;
  readonly codigo: string;
  readonly nome: string;
  readonly paiId: string | null;
  /** Raiz = 1. */
  readonly nivel: number;
  readonly ativo: boolean;
  readonly versao: number;
  /** Só pela situação; vazia sem `cadastros.gerenciar`. */
  readonly acoesPermitidas: readonly AcaoDoCentroDeCusto[];
}

function acoesDe(dados: DadosDoCentroDeCusto, ator: Ator): readonly AcaoDoCentroDeCusto[] {
  if (!ator.pode(PERMISSAO_DOS_CENTROS)) return [];
  return dados.ativo ? ['alterar', 'mover', 'desativar'] : ['alterar', 'mover', 'ativar'];
}

/** Campo a campo, nunca a linha do banco. O nível vem da árvore (o service calcula). */
export class CentroDeCustoMapper {
  paraDto(dados: DadosDoCentroDeCusto, nivel: number, ator: Ator): CentroDeCustoDto {
    return {
      id: dados.id,
      codigo: dados.codigo,
      nome: dados.nome,
      paiId: dados.paiId,
      nivel,
      ativo: dados.ativo,
      versao: dados.versao,
      acoesPermitidas: acoesDe(dados, ator),
    };
  }
}
