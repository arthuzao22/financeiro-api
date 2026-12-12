import type { Logger } from '../logger.js';
import type { DestinoDeEventos, EventoDoOutbox } from './evento-do-outbox.js';

/**
 * Destino provisório do worker enquanto nenhum consumidor real existe (tempo real e notificações
 * entram em sprints seguintes): registra o evento em nível debug, sem o payload.
 */
export class DestinoNoLog implements DestinoDeEventos {
  constructor(private readonly logger: Logger) {}

  async entregar(evento: EventoDoOutbox): Promise<void> {
    const { id, organizacaoId, tipo, agregadoTipo, agregadoId } = evento;
    this.logger.debug(
      { eventoId: id.toString(), organizacaoId, tipo, agregadoTipo, agregadoId },
      'evento do outbox publicado',
    );
    await Promise.resolve();
  }
}
