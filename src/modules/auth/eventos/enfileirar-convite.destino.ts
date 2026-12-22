import type { EnfileiradorDeJobs } from '../../../infra/jobs/tarefa-da-fila.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { lerPayload } from '../../../infra/outbox/ler-payload.js';
import { FILA_DE_EMAIL_DE_AUTH, PayloadDeConvite } from './eventos-de-auth.js';

/**
 * Destino do outbox para o convite (S1.7): enfileira o job `auth.enviar-email` do tipo `convite`
 * com o usuário e a empresa. Como no `EnfileirarEmail`, a chave é o id do evento: o mesmo evento
 * nunca vira dois jobs; um reenvio é outro evento (e o job dele anula o link anterior).
 */
export class EnfileirarConvite implements DestinoDeEventos {
  constructor(private readonly fila: EnfileiradorDeJobs) {}

  async entregar(evento: EventoDoOutbox): Promise<void> {
    const { usuarioId, organizacaoId } = lerPayload(PayloadDeConvite, evento);
    await this.fila.enfileirar({
      fila: FILA_DE_EMAIL_DE_AUTH,
      dados: { tipo: 'convite', usuarioId, organizacaoId },
      chaveUnica: `outbox:${evento.id.toString()}`,
    });
  }
}
