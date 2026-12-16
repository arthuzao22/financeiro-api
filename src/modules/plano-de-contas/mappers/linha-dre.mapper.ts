import type { SinalDeLinhaDre, TipoDeLinhaDre } from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { DadosDaLinhaDre } from '../repositories/linhas-dre.repository.js';
import { PERMISSAO_DO_PLANO } from './categoria.mapper.js';

/** Ações que o painel mostra para a linha da DRE (reordenar é da estrutura inteira). */
export const ACOES_DA_LINHA_DRE = ['alterar', 'desativar', 'ativar'] as const;
export type AcaoDaLinhaDre = (typeof ACOES_DA_LINHA_DRE)[number];

/** Uma linha da estrutura da DRE da empresa no painel. */
export interface LinhaDreDto {
  readonly id: string;
  readonly codigo: string;
  readonly nome: string;
  readonly ordem: number;
  readonly tipo: TipoDeLinhaDre;
  readonly sinal: SinalDeLinhaDre | null;
  readonly ativo: boolean;
  readonly versao: number;
  /** Só pela situação; vazia sem `cadastros.gerenciar`. */
  readonly acoesPermitidas: readonly AcaoDaLinhaDre[];
}

function acoesDe(dados: DadosDaLinhaDre, ator: Ator): readonly AcaoDaLinhaDre[] {
  if (!ator.pode(PERMISSAO_DO_PLANO)) return [];
  return dados.ativo ? ['alterar', 'desativar'] : ['alterar', 'ativar'];
}

/** Campo a campo, nunca a linha do banco. */
export class LinhaDreMapper {
  paraDto(dados: DadosDaLinhaDre, ator: Ator): LinhaDreDto {
    return {
      id: dados.id,
      codigo: dados.codigo,
      nome: dados.nome,
      ordem: dados.ordem,
      tipo: dados.tipo,
      sinal: dados.sinal,
      ativo: dados.ativo,
      versao: dados.versao,
      acoesPermitidas: acoesDe(dados, ator),
    };
  }
}
