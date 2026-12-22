import type { EnfileiradorDeJobs } from '../../../infra/jobs/tarefa-da-fila.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { lerPayload } from '../../../infra/outbox/ler-payload.js';
import { PayloadDeCadastroConfirmado } from '../../auth/eventos/eventos-de-auth.js';
import { FILA_NOTIFICAR_PLATAFORMA_CADASTRO } from './eventos-de-cadastro.js';

/**
 * Destino do outbox para `cadastro.confirmado` (S2.5): enfileira o job que avisa a plataforma.
 * Sem empresa pendente no evento (o cadastro já foi aprovado ou rejeitado), não há o que avisar.
 * A chave é o id do evento: o mesmo evento nunca vira dois jobs.
 */
export class EnfileirarNotificacaoDeCadastro implements DestinoDeEventos {
  constructor(private readonly fila: EnfileiradorDeJobs) {}

  async entregar(evento: EventoDoOutbox): Promise<void> {
    const { usuarioId, organizacaoId } = lerPayload(PayloadDeCadastroConfirmado, evento);
    if (organizacaoId === null) return;
    await this.fila.enfileirar({
      fila: FILA_NOTIFICAR_PLATAFORMA_CADASTRO,
      dados: { organizacaoId, usuarioId },
      chaveUnica: `outbox:${evento.id.toString()}`,
    });
  }
}
