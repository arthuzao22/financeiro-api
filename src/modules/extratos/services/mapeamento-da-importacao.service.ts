import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { MapeamentosCsvRepository } from '../repositories/mapeamentos-csv.repository.js';

export interface PedidoDeMapeamento {
  readonly organizacaoId: string;
  readonly id: string;
  readonly contaId: string;
}

/** O modelo escolhido para importar um CSV numa conta. */
export class MapeamentoDaImportacaoService {
  constructor(private readonly mapeamentos: Pick<MapeamentosCsvRepository, 'obter'>) {}

  /**
   * A config de agora, para a importação guardar a cópia dela. Recusas (422), todas com
   * `detalhes.mapeamentoId`, nesta ordem: `mapeamento_csv_inexistente` (ou de outra empresa),
   * `mapeamento_csv_de_outra_conta` e `mapeamento_csv_inativo`.
   */
  async copiar(tx: Tx, { organizacaoId, id, contaId }: PedidoDeMapeamento): Promise<MapeamentoCsv> {
    const detalhes = { mapeamentoId: id };
    const modelo = await this.mapeamentos.obter(tx, { organizacaoId, id });
    if (modelo === null) throw new ErroRegra('mapeamento_csv_inexistente', detalhes);
    if (modelo.contaId !== null && modelo.contaId !== contaId) {
      throw new ErroRegra('mapeamento_csv_de_outra_conta', detalhes);
    }
    if (!modelo.ativo) throw new ErroRegra('mapeamento_csv_inativo', detalhes);
    return modelo.config;
  }
}
