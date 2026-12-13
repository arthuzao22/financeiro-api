import type { DestinoDeEventos, EventoDoOutbox } from './evento-do-outbox.js';

/**
 * Entrega cada evento ao destino registrado para o `tipo` dele (ex.: `auth.redefinicao_solicitada`
 * → e-mail); tipo sem destino próprio vai ao `padrao` (hoje o log).
 */
export class DestinoPorTipo implements DestinoDeEventos {
  constructor(
    private readonly porTipo: ReadonlyMap<string, DestinoDeEventos>,
    private readonly padrao: DestinoDeEventos,
  ) {}

  async entregar(evento: EventoDoOutbox): Promise<void> {
    await (this.porTipo.get(evento.tipo) ?? this.padrao).entregar(evento);
  }
}
