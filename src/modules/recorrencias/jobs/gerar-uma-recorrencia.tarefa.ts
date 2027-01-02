import type { PoliticaDeRetentativa, TarefaDaFila } from '../../../infra/jobs/tarefa-da-fila.js';
import { FILA_GERAR_UMA, PedidoDeGerarUma } from '../eventos/eventos-da-recorrencia.js';
import type { GeracaoDeTitulosService } from '../services/geracao-de-titulos.service.js';
import { FalhaDaGeracao } from './falha-da-geracao.js';

/**
 * Tarefa `recorrencias.gerar-uma` (S8.4, D117 i): o mesmo que o job faz, para uma recorrência, logo depois da
 * escrita que a deixou no prazo. Se as tentativas acabarem, o job do dia seguinte gera.
 */
export class GerarUmaRecorrencia implements TarefaDaFila {
  readonly fila = FILA_GERAR_UMA;

  constructor(
    private readonly geracao: Pick<GeracaoDeTitulosService, 'gerar'>,
    readonly retentativa: PoliticaDeRetentativa,
  ) {}

  async executar(dados: unknown): Promise<void> {
    const pedido = PedidoDeGerarUma.parse(dados);
    try {
      await this.geracao.gerar(pedido);
    } catch (erro) {
      throw new FalhaDaGeracao(this.fila, erro);
    }
  }
}
