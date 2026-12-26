// Apoio dos avisos de conta (S6.F4, D88): lê o outbox, entrega pelo destino do worker e lê o que foi gravado.
import { montarDestinosDeConta } from '../../../composicao/avisos-de-conta.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { eventosPara, type Recebida, recebidasPor } from '../../aprovacoes/__tests__/apoio-de-avisos.js';
import { banco } from '../../auth/__tests__/cenario-de-auth.js';

const DESTINOS = new Map(montarDestinosDeConta({ banco }));

/** Na ordem do worker. */
export const eventosDeConta = async (empresa: string): Promise<EventoDoOutbox[]> =>
  eventosPara(empresa, [...DESTINOS.keys()]);

/** Os eventos da primeira transferência: tipo, conta e payload. */
export async function primeirasNa(empresa: string): Promise<unknown[]> {
  const eventos = await eventosPara(empresa, ['conta.primeira_transferencia']);
  return eventos.map(({ agregadoId, payload }) => [agregadoId, payload]);
}

/** Entrega todos, inclusive os já entregues, e devolve o que cada pessoa tem. */
export async function avisadosEm(empresa: string, usuarioIds: readonly string[]): Promise<Recebida[]> {
  for (const evento of await eventosDeConta(empresa)) await DESTINOS.get(evento.tipo)?.entregar(evento);
  return recebidasPor(usuarioIds);
}
