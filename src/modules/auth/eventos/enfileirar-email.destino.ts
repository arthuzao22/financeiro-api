import type { EnfileiradorDeJobs } from '../../../infra/jobs/tarefa-da-fila.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { lerPayload } from '../../../infra/outbox/ler-payload.js';
import { FILA_DE_EMAIL_DE_AUTH, PayloadDeUsuario, type TipoDeEmailDeAuth } from './eventos-de-auth.js';

/**
 * Destino do outbox para os eventos de identidade: só enfileira o job `auth.enviar-email`
 * (rápido, dentro do lote). A chave é o id do evento: se o lote desfizer e o evento sair de novo,
 * o pg-boss não cria um segundo job.
 */
export class EnfileirarEmail implements DestinoDeEventos {
  constructor(
    private readonly tipo: TipoDeEmailDeAuth,
    private readonly fila: EnfileiradorDeJobs,
  ) {}

  async entregar(evento: EventoDoOutbox): Promise<void> {
    const { usuarioId } = lerPayload(PayloadDeUsuario, evento);
    await this.fila.enfileirar({
      fila: FILA_DE_EMAIL_DE_AUTH,
      dados: { tipo: this.tipo, usuarioId },
      chaveUnica: `outbox:${evento.id.toString()}`,
    });
  }
}
