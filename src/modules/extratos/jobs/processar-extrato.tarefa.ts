import type { PoliticaDeRetentativa, TarefaDaFila } from '../../../infra/jobs/tarefa-da-fila.js';
import { FILA_PROCESSAR_EXTRATO, PedidoDeProcessamento } from '../eventos/eventos-da-importacao.js';
import type { ProcessamentoDeExtratosService } from '../services/processamento-de-extratos.service.js';

/**
 * Job `extratos.processar` (S7.3b). Arquivo recusado não é falha do job: fica na importação. O que sobe daqui
 * (storage ou banco fora do ar) o pg-boss refaz; acabadas as tentativas, `aoEsgotar` encerra a importação.
 */
export class ProcessarExtrato implements TarefaDaFila {
  readonly fila = FILA_PROCESSAR_EXTRATO;

  constructor(
    private readonly processamento: Pick<ProcessamentoDeExtratosService, 'processar'>,
    readonly retentativa: PoliticaDeRetentativa,
    readonly aoEsgotar: TarefaDaFila,
  ) {}

  async executar(dados: unknown): Promise<void> {
    await this.processamento.processar(PedidoDeProcessamento.parse(dados));
  }
}
