import type { DestinoDeEventos } from '../infra/outbox/evento-do-outbox.js';
import {
  AvisarAprovacoes,
  type AvisosPorAcao,
} from '../modules/aprovacoes/eventos/avisar-aprovacoes.destino.js';
import { AvisarAlcanceReduzido } from '../modules/aprovacoes/eventos/avisar-alcance-reduzido.destino.js';
import { AvisarRegraMudou } from '../modules/aprovacoes/eventos/avisar-regra-mudou.destino.js';
import {
  AvisoAoCriador,
  TITULO_APROVADO,
  TITULO_REJEITADO,
} from '../modules/aprovacoes/eventos/aviso-ao-criador.js';
import { GravadorDeAvisos } from '../modules/aprovacoes/eventos/gravador-de-avisos.js';
import { AvisoDeReaplicacao } from '../modules/aprovacoes/eventos/aviso-de-reaplicacao.js';
import { AvisoPendente } from '../modules/aprovacoes/eventos/aviso-pendente.js';
import { AvisoSemAprovador } from '../modules/aprovacoes/eventos/aviso-sem-aprovador.js';
import {
  EVENTO_ALCANCE_REDUZIDO,
  EVENTO_APROVACAO_ABERTA,
  EVENTO_REGRA_MUDOU,
  EVENTO_STATUS_DA_APROVACAO,
} from '../modules/aprovacoes/eventos/eventos-de-aprovacoes.js';
import { CentralDeAprovacoesRepository } from '../modules/aprovacoes/repositories/central-de-aprovacoes.repository.js';
import { DestinosDaRegraRepository } from '../modules/aprovacoes/repositories/destinos-da-regra.repository.js';
import { RegrasDeAprovacaoRepository } from '../modules/aprovacoes/repositories/regras-de-aprovacao.repository.js';
import { montarMotor } from './aprovacoes.js';
import type { Base } from './base.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarServicoDeNotificacoes } from './notificacoes.js';

/** Quem é avisado em cada ação da solicitação (S5.6c, S5.6d). */
export function montarAvisosPorAcao(): AvisosPorAcao {
  const pendente = new AvisoPendente(montarMotor());
  const semAprovador = new AvisoSemAprovador();
  return new Map([
    ['aberta', [pendente, semAprovador, new AvisoDeReaplicacao()]],
    ['registrar_aprovacao', [semAprovador]],
    ['avancar_nivel', [pendente, semAprovador]],
    ['aprovar', [new AvisoAoCriador(TITULO_APROVADO)]],
    ['rejeitar', [new AvisoAoCriador(TITULO_REJEITADO)]],
  ]);
}

/** Lê a solicitação e grava os avisos dela: o destino do outbox e a conferência diária usam o mesmo. */
export function montarGravadorDeAvisos(base: Pick<Base, 'banco'>): GravadorDeAvisos {
  return new GravadorDeAvisos({
    central: new CentralDeAprovacoesRepository(),
    vinculos: montarVinculosDaEmpresa(),
    notificacoes: montarServicoDeNotificacoes(base),
  });
}

/** Destinos do outbox do módulo (S5.6): entram no mapa por tipo do worker. */
export function montarDestinosDeAprovacao(base: Pick<Base, 'banco'>): [string, DestinoDeEventos][] {
  const { banco } = base;
  const vinculos = montarVinculosDaEmpresa();
  const notificacoes = montarServicoDeNotificacoes(base);
  const regras = new RegrasDeAprovacaoRepository();
  const daRegra = new AvisarRegraMudou({ banco, regras, vinculos, notificacoes });
  const destinos = new DestinosDaRegraRepository();
  const doAlcance = new AvisarAlcanceReduzido({ banco, destinos, vinculos, notificacoes });
  const daSolicitacao = new AvisarAprovacoes({
    banco,
    gravador: montarGravadorDeAvisos(base),
    avisos: montarAvisosPorAcao(),
  });
  return [
    [EVENTO_REGRA_MUDOU, daRegra],
    [EVENTO_ALCANCE_REDUZIDO, doAlcance],
    [EVENTO_APROVACAO_ABERTA, daSolicitacao],
    [EVENTO_STATUS_DA_APROVACAO, daSolicitacao],
  ];
}
