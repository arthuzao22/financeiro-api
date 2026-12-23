import type { z } from 'zod';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { lerPayload } from '../../../infra/outbox/ler-payload.js';
import type { Gatilho } from './aviso-de-aprovacao.js';
import {
  EVENTO_APROVACAO_ABERTA,
  EVENTO_STATUS_DA_APROVACAO,
  PayloadDaAprovacaoAberta,
  PayloadDoStatusDaAprovacao,
} from './eventos-de-aprovacoes.js';

const FORMATO_DO_EVENTO: ReadonlyMap<string, z.ZodType<Gatilho>> = new Map<string, z.ZodType<Gatilho>>([
  [
    EVENTO_APROVACAO_ABERTA,
    PayloadDaAprovacaoAberta.transform((payload): Gatilho => ({ acao: 'aberta', ...payload })),
  ],
  [
    EVENTO_STATUS_DA_APROVACAO,
    PayloadDoStatusDaAprovacao.transform(({ acao }): Gatilho => ({ acao, motivo: null, autorId: null })),
  ],
]);

/** O que o evento conta sobre a solicitação. Outro tipo, ou payload fora do formato: erro permanente. */
export function gatilhoDo(evento: EventoDoOutbox): Gatilho {
  const formato = FORMATO_DO_EVENTO.get(evento.tipo);
  if (formato === undefined) {
    throw new ErroPermanenteDoEvento('EventoDesconhecido', 'aprovacao: tipo de evento sem aviso');
  }
  return lerPayload(formato, evento);
}
