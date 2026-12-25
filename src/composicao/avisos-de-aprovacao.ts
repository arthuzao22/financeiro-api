import type { AssuntoDaSolicitacao } from '../domain/aprovacoes/assunto-da-solicitacao.js';
import type { DestinoDeEventos } from '../infra/outbox/evento-do-outbox.js';
import {
  AvisarAprovacoes,
  type AvisosPorAssunto,
} from '../modules/aprovacoes/eventos/avisar-aprovacoes.destino.js';
import { AvisarAlcanceReduzido } from '../modules/aprovacoes/eventos/avisar-alcance-reduzido.destino.js';
import { AvisarRegraMudou } from '../modules/aprovacoes/eventos/avisar-regra-mudou.destino.js';
import {
  AvisoDeDesfecho,
  EXCESSO_APROVADO,
  EXCESSO_APROVADO_SEM_TETO,
  EXCESSO_REJEITADO,
  TITULO_APROVADO,
  TITULO_REJEITADO,
} from '../modules/aprovacoes/eventos/aviso-de-desfecho.js';
import { AvisoDeExcessoAprovado } from '../modules/aprovacoes/eventos/aviso-de-excesso-aprovado.js';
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
import { TEXTOS_DO_EXCESSO, TEXTOS_DO_TITULO } from '../modules/aprovacoes/eventos/textos-da-aprovacao.js';
import { CentralDeAprovacoesRepository } from '../modules/aprovacoes/repositories/central-de-aprovacoes.repository.js';
import { DestinosDaRegraRepository } from '../modules/aprovacoes/repositories/destinos-da-regra.repository.js';
import { RegrasDeAprovacaoRepository } from '../modules/aprovacoes/repositories/regras-de-aprovacao.repository.js';
import { montarMotor } from './aprovacoes.js';
import type { Base } from './base.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarServicoDeNotificacoes } from './notificacoes.js';

/** O nível que ninguém pode cumprir: no destino do outbox e na conferência diária. */
export function montarAvisosSemAprovador(): Readonly<Record<AssuntoDaSolicitacao, AvisoSemAprovador>> {
  return {
    titulo: new AvisoSemAprovador(TEXTOS_DO_TITULO),
    excesso: new AvisoSemAprovador(TEXTOS_DO_EXCESSO),
  };
}

/** Quem é avisado em cada ação da solicitação, do título (S5.6c, S5.6d) e de excesso (S6.4d3). */
export function montarAvisosPorAssunto(): AvisosPorAssunto {
  const motor = montarMotor();
  const doTitulo = new AvisoPendente(motor, TEXTOS_DO_TITULO);
  const doExcesso = new AvisoPendente(motor, TEXTOS_DO_EXCESSO);
  const semAprovador = montarAvisosSemAprovador();
  const excessoAprovado = new AvisoDeExcessoAprovado(
    new AvisoDeDesfecho(EXCESSO_APROVADO),
    new AvisoDeDesfecho(EXCESSO_APROVADO_SEM_TETO),
  );
  return {
    titulo: new Map([
      ['aberta', [doTitulo, semAprovador.titulo, new AvisoDeReaplicacao()]],
      ['registrar_aprovacao', [semAprovador.titulo]],
      ['avancar_nivel', [doTitulo, semAprovador.titulo]],
      ['aprovar', [new AvisoDeDesfecho(TITULO_APROVADO)]],
      ['rejeitar', [new AvisoDeDesfecho(TITULO_REJEITADO)]],
    ]),
    excesso: new Map([
      ['aberta', [doExcesso, semAprovador.excesso]],
      ['registrar_aprovacao', [semAprovador.excesso]],
      ['avancar_nivel', [doExcesso, semAprovador.excesso]],
      ['aprovar', [excessoAprovado]],
      ['rejeitar', [new AvisoDeDesfecho(EXCESSO_REJEITADO)]],
    ]),
  };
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
    avisos: montarAvisosPorAssunto(),
  });
  return [
    [EVENTO_REGRA_MUDOU, daRegra],
    [EVENTO_ALCANCE_REDUZIDO, doAlcance],
    [EVENTO_APROVACAO_ABERTA, daSolicitacao],
    [EVENTO_STATUS_DA_APROVACAO, daSolicitacao],
  ];
}
