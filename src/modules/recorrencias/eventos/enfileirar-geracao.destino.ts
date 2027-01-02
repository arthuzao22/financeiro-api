import type { EnfileiradorDeJobs } from '../../../infra/jobs/tarefa-da-fila.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { AGREGADO_DA_RECORRENCIA, FILA_GERAR_UMA } from './eventos-da-recorrencia.js';

/** `recorrencia.a_gerar` → tarefa `recorrencias.gerar-uma`. A chave é o id do evento: nunca vira duas. */
export class EnfileirarGeracao implements DestinoDeEventos {
  constructor(private readonly fila: EnfileiradorDeJobs) {}

  async entregar({
    id: eventoId,
    tipo,
    organizacaoId,
    agregadoTipo,
    agregadoId,
  }: EventoDoOutbox): Promise<void> {
    if (organizacaoId === null || agregadoTipo !== AGREGADO_DA_RECORRENCIA) {
      throw new ErroPermanenteDoEvento('EventoInvalido', `${tipo}: sem empresa, ou não é de recorrência`);
    }
    await this.fila.enfileirar({
      fila: FILA_GERAR_UMA,
      dados: { organizacaoId, id: agregadoId },
      chaveUnica: `outbox:${eventoId.toString()}`,
    });
  }
}
