import type { EnfileiradorDeJobs } from '../../../infra/jobs/tarefa-da-fila.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { lerPayload } from '../../../infra/outbox/ler-payload.js';
import { FILA_PROCESSAR_EXTRATO, PayloadDaImportacaoCriada } from './eventos-da-importacao.js';

/** `importacao.criada` → job `extratos.processar`. A chave é o id do evento: o mesmo evento nunca vira dois. */
export class EnfileirarProcessamento implements DestinoDeEventos {
  constructor(private readonly fila: EnfileiradorDeJobs) {}

  async entregar(evento: EventoDoOutbox): Promise<void> {
    const { usuarioId } = lerPayload(PayloadDaImportacaoCriada, evento);
    const { organizacaoId, agregadoId: importacaoId } = evento;
    if (organizacaoId === null) {
      throw new ErroPermanenteDoEvento('EventoSemEmpresa', `${evento.tipo} sem empresa`);
    }
    await this.fila.enfileirar({
      fila: FILA_PROCESSAR_EXTRATO,
      dados: { importacaoId, organizacaoId, usuarioId },
      chaveUnica: `outbox:${evento.id.toString()}`,
    });
  }
}
