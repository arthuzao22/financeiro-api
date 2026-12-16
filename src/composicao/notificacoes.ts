import type { DestinoDeEventos } from '../infra/outbox/evento-do-outbox.js';
import { NotificacoesController } from '../modules/notificacoes/controllers/notificacoes.controller.js';
import { EVENTO_NOTIFICAR } from '../modules/notificacoes/eventos/eventos-de-notificacoes.js';
import { GravarNotificacao } from '../modules/notificacoes/eventos/gravar-notificacao.destino.js';
import { NotificacaoMapper } from '../modules/notificacoes/mappers/notificacao.mapper.js';
import { NotificacoesRepository } from '../modules/notificacoes/repositories/notificacoes.repository.js';
import { NotificacoesService } from '../modules/notificacoes/services/notificacoes.service.js';
import { IdDaNotificacaoValidator } from '../modules/notificacoes/validators/id-da-notificacao.validator.js';
import { ListarNotificacoesValidator } from '../modules/notificacoes/validators/listar-notificacoes.validator.js';
import type { Base } from './base.js';

/** O service de notificações (outros módulos e o worker o recebem; nunca o repository). */
export function montarServicoDeNotificacoes(base: Pick<Base, 'banco'>): NotificacoesService {
  return new NotificacoesService({
    banco: base.banco,
    notificacoes: new NotificacoesRepository(),
    mapper: new NotificacaoMapper(),
  });
}

/** /notificacoes (S2.8): listar, contar e marcar como lida. */
export function montarNotificacoes(base: Pick<Base, 'banco'>): NotificacoesController {
  return new NotificacoesController(montarServicoDeNotificacoes(base), {
    id: new IdDaNotificacaoValidator(),
    listar: new ListarNotificacoesValidator(),
  });
}

/** Worker: o destino do outbox que grava as notificações pedidas por `notificacao.criar` (S2.8). */
export function montarDestinoDeNotificacoes(
  base: Pick<Base, 'banco' | 'logger'>,
): [string, DestinoDeEventos] {
  const { banco, logger } = base;
  return [
    EVENTO_NOTIFICAR,
    new GravarNotificacao({ banco, notificacoes: montarServicoDeNotificacoes(base), logger }),
  ];
}
