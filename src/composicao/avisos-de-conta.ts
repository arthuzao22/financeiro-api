import type { DestinoDeEventos } from '../infra/outbox/evento-do-outbox.js';
import { AvisarSobreConta } from '../modules/contas-financeiras/eventos/avisar-sobre-conta.destino.js';
import {
  EVENTO_CONTA_CRIADA,
  EVENTO_PRIMEIRA_TRANSFERENCIA,
} from '../modules/contas-financeiras/eventos/eventos-da-conta.js';
import { ContasRepository } from '../modules/contas-financeiras/repositories/contas.repository.js';
import type { Base } from './base.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarServicoDeNotificacoes } from './notificacoes.js';

/** Destinos do outbox das contas (S6.F4, D88): entram no mapa por tipo do worker. */
export function montarDestinosDeConta({ banco }: Pick<Base, 'banco'>): [string, DestinoDeEventos][] {
  const destino = new AvisarSobreConta({
    banco,
    contas: new ContasRepository(),
    vinculos: montarVinculosDaEmpresa(),
    notificacoes: montarServicoDeNotificacoes({ banco }),
  });
  return [
    [EVENTO_CONTA_CRIADA, destino],
    [EVENTO_PRIMEIRA_TRANSFERENCIA, destino],
  ];
}
