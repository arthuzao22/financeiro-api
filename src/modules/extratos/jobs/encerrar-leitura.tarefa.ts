import type { PoliticaDeRetentativa, TarefaDaFila } from '../../../infra/jobs/tarefa-da-fila.js';
import { FILA_ENCERRAR_LEITURA, PedidoDeProcessamento } from '../eventos/eventos-da-importacao.js';
import type { EncerramentoDaLeituraService } from '../services/encerramento-da-leitura.service.js';

/** Job `extratos.encerrar` (S7.3b): recebe o pedido cujas tentativas em `extratos.processar` acabaram. */
export class EncerrarLeitura implements TarefaDaFila {
  readonly fila = FILA_ENCERRAR_LEITURA;

  constructor(
    private readonly encerramento: Pick<EncerramentoDaLeituraService, 'encerrar'>,
    readonly retentativa: PoliticaDeRetentativa,
  ) {}

  async executar(dados: unknown): Promise<void> {
    await this.encerramento.encerrar(PedidoDeProcessamento.parse(dados));
  }
}
