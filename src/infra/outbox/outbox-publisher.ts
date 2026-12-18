import type { Tx } from '../db/banco.js';
import type { EventoDeDominio, PublicadorDeEventos } from '../transicoes/portas.js';

export type { EventoDeDominio } from '../transicoes/portas.js';

/**
 * Grava o evento na MESMA transação da mudança; o worker publica depois do COMMIT
 * (`DespachanteDoOutbox`). Se a transação falhar, o evento nunca existiu.
 *
 * `createMany`, e não `create`: o RLS deixa a API inserir no outbox, mas não ler, e o `create`
 * do Prisma sempre faz INSERT ... RETURNING. A política de INSERT só aceita a empresa do
 * contexto e recusa a leitura consolidada (`app_somente_leitura`).
 */
export class OutboxPublisher implements PublicadorDeEventos<Tx> {
  async publicar(tx: Tx, evento: EventoDeDominio): Promise<void> {
    await tx.eventoOutbox.createMany({ data: [{ ...evento }] });
  }

  /** Um INSERT para todos, na ordem recebida (o worker entrega por id). */
  async publicarLote(tx: Tx, eventos: readonly EventoDeDominio[]): Promise<void> {
    if (eventos.length === 0) return;
    await tx.eventoOutbox.createMany({ data: eventos.map((evento) => ({ ...evento })) });
  }
}
