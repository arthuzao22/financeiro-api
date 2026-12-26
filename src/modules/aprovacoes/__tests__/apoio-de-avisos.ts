import { z } from 'zod';
import { montarDestinosDeAprovacao } from '../../../composicao/avisos-de-aprovacao.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { banco } from '../../auth/__tests__/cenario-de-auth.js';

/** Apoio dos avisos do módulo (S5.6): lê o outbox, entrega pelo destino do worker e lê o que foi gravado. */

const DESTINOS = new Map(montarDestinosDeAprovacao({ banco }));
export const EVENTOS_DA_SOLICITACAO = ['aprovacao.aberta', 'aprovacao.status_alterado'] as const;

/** O destino que o worker usa para o tipo. */
export function destinoDe(tipo: string): DestinoDeEventos {
  const destino = DESTINOS.get(tipo);
  if (destino === undefined) throw new Error(`sem destino para ${tipo}`);
  return destino;
}

const Eventos = z.array(
  z.object({
    id: z.string().transform(BigInt),
    organizacaoId: z.string(),
    tipo: z.string(),
    agregadoTipo: z.string(),
    agregadoId: z.string(),
    payload: z.unknown(),
  }),
);

/** Eventos da empresa, dos tipos dados, na ordem do worker. */
export async function eventosPara(empresa: string, tipos: readonly string[]): Promise<EventoDoOutbox[]> {
  const { rows } = await dono.query(
    `select id::text, organizacao_id as "organizacaoId", tipo, agregado_tipo as "agregadoTipo",
            agregado_id as "agregadoId", payload
       from eventos_outbox e where organizacao_id = $1 and tipo = any($2::text[]) order by e.id`,
    [empresa, [...tipos]],
  );
  return Eventos.parse(rows);
}

/** Entrega de novo todos os eventos de solicitação da empresa: os já entregues não podem duplicar. */
export async function entregarDaSolicitacao(empresa: string): Promise<void> {
  for (const evento of await eventosPara(empresa, EVENTOS_DA_SOLICITACAO)) {
    await destinoDe(evento.tipo).entregar(evento);
  }
}

export interface Recebida {
  readonly usuarioId: string;
  readonly organizacaoId: string | null;
  readonly tipo: string;
  readonly titulo: string;
  readonly corpo: string | null;
  readonly dados: unknown;
}

export async function recebidasPor(usuarioIds: readonly string[]): Promise<Recebida[]> {
  return banco.comSistema(async (tx) =>
    tx.notificacao.findMany({
      where: { usuarioId: { in: [...usuarioIds] } },
      select: { usuarioId: true, organizacaoId: true, tipo: true, titulo: true, corpo: true, dados: true },
      orderBy: { id: 'asc' },
    }),
  );
}
