import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import type { DadosDoMapeamentoCsv } from '../repositories/mapeamentos-csv.repository.js';

/** As três são o `PATCH`; desativar e ativar mandam `ativo`. */
export const ACOES_DO_MAPEAMENTO_CSV = ['alterar', 'desativar', 'ativar'] as const;
export type AcaoDoMapeamentoCsv = (typeof ACOES_DO_MAPEAMENTO_CSV)[number];

export interface MapeamentoCsvDto {
  readonly id: string;
  readonly contaId: string | null;
  readonly nome: string;
  readonly config: MapeamentoCsv;
  readonly ativo: boolean;
  readonly versao: number;
  readonly acoesPermitidas: readonly AcaoDoMapeamentoCsv[];
}

/** Só pela situação: quem lê os modelos tem a mesma permissão de quem os altera. */
export class MapeamentoCsvMapper {
  paraDto({ id, contaId, nome, config, ativo, versao }: DadosDoMapeamentoCsv): MapeamentoCsvDto {
    const acoesPermitidas: AcaoDoMapeamentoCsv[] = ['alterar', ativo ? 'desativar' : 'ativar'];
    return { id, contaId, nome, config, ativo, versao, acoesPermitidas };
  }
}
