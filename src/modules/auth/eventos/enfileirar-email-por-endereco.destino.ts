import type { EnfileiradorDeJobs } from '../../../infra/jobs/tarefa-da-fila.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { lerPayload } from '../../../infra/outbox/ler-payload.js';
import {
  FILA_DE_EMAIL_POR_ENDERECO,
  PayloadDeEndereco,
  type TipoDeEmailPorEndereco,
} from './eventos-de-auth.js';

/**
 * Destino do outbox para os e-mails por endereço (S2.5): enfileira o job
 * `auth.enviar-email-por-endereco`. A chave é o id do evento, como no `EnfileirarEmail`.
 */
export class EnfileirarEmailPorEndereco implements DestinoDeEventos {
  constructor(
    private readonly tipo: TipoDeEmailPorEndereco,
    private readonly fila: EnfileiradorDeJobs,
  ) {}

  async entregar(evento: EventoDoOutbox): Promise<void> {
    const { email } = lerPayload(PayloadDeEndereco, evento);
    await this.fila.enfileirar({
      fila: FILA_DE_EMAIL_POR_ENDERECO,
      dados: { tipo: this.tipo, email },
      chaveUnica: `outbox:${evento.id.toString()}`,
    });
  }
}
