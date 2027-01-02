import { AgendadorDeJobs } from '../infra/jobs/agendador-de-jobs.js';
import type { Job } from '../infra/jobs/job.js';
import type { EnfileiradorDeJobs, TarefaDaFila } from '../infra/jobs/tarefa-da-fila.js';
import { type ControleDaVarredura, VarreduraPeriodica } from '../infra/jobs/varredura-periodica.js';
import { DespachanteDoOutbox } from '../infra/outbox/despachante-do-outbox.js';
import { DestinoNoLog } from '../infra/outbox/destino-no-log.js';
import { DestinoPorTipo } from '../infra/outbox/destino-por-tipo.js';
import { OutboxRepository } from '../infra/outbox/outbox.repository.js';
import type { DestinoDeEventos } from '../infra/outbox/evento-do-outbox.js';
import { montarDestinosDeAprovacao } from './avisos-de-aprovacao.js';
import { montarDestinosDeConta } from './avisos-de-conta.js';
import type { Base } from './base.js';
import { montarConferenciaDeSaldos } from './conferencia-de-saldos.js';
import { montarEmails } from './emails.js';
import { montarDestinosDeExtrato, montarProcessamentoDeExtratos } from './extratos.js';
import { montarDestinosDeRecorrencia, montarGeracaoDeRecorrencias } from './geracao-de-recorrencias.js';
import { montarLembretesDeAprovacao } from './lembretes-de-aprovacao.js';
import { montarDestinoDeNotificacoes } from './notificacoes.js';

const INTERVALO_OUTBOX_MS = 1000;

/** Peças do processo `npm run worker`: jobs agendados (pg-boss) e varreduras curtas. */
export interface PecasDoWorker {
  readonly agendador: AgendadorDeJobs;
  /** Cada `*.job.ts`, com a agenda dele, ex.: `aprovacoes.lembrar` (S5.6e). */
  readonly jobs: readonly Job[];
  /** Filas sob demanda (com retentativa), ex.: `auth.enviar-email` (S1.4). */
  readonly tarefas: readonly TarefaDaFila[];
  readonly varreduras: readonly VarreduraPeriodica[];
}

/**
 * Esvazia o outbox enquanto houver evento entregue; parado, confere de novo a cada segundo. Uma
 * falha no lote encerra a rodada (o evento volta no próximo intervalo, sem queimar tentativas em
 * sequência), e `parar()` interrompe entre um lote e outro. O destino é escolhido pelo tipo do
 * evento (e-mails de identidade, S1.4: só enfileiram o job); os demais vão ao log até existir
 * consumidor real. As filas precisam estar iniciadas antes da varredura (`worker.ts`).
 */
function montarVarreduraDoOutbox(
  base: Base,
  destinos: ReadonlyMap<string, DestinoDeEventos>,
): VarreduraPeriodica {
  const { banco, logger, rastreador } = base;
  const despachante = new DespachanteDoOutbox({
    banco,
    outbox: new OutboxRepository(),
    destino: new DestinoPorTipo(destinos, new DestinoNoLog(logger)),
    logger,
    rastreador,
  });
  const executar = async (controle: ControleDaVarredura): Promise<void> => {
    while (controle.ativa()) {
      const { entregues, falhas } = await despachante.publicarLote();
      if (entregues === 0 || falhas > 0) return;
    }
  };
  const definicao = { nome: 'outbox', intervaloMs: INTERVALO_OUTBOX_MS, executar };
  return new VarreduraPeriodica(definicao, logger, rastreador);
}

/** Todo evento do outbox com destino próprio; o que faltar aqui só vai ao log. */
export function montarDestinosDoOutbox(
  base: Base,
  fila: EnfileiradorDeJobs,
  dosEmails: ReadonlyMap<string, DestinoDeEventos>,
): ReadonlyMap<string, DestinoDeEventos> {
  return new Map([
    ...dosEmails,
    montarDestinoDeNotificacoes(base),
    ...montarDestinosDeAprovacao(base),
    ...montarDestinosDeConta(base),
    ...montarDestinosDeExtrato(fila),
    ...montarDestinosDeRecorrencia(fila),
  ]);
}

/** Só a `Base`: o worker não monta rotas, limitadores nem o Valkey da API. */
export function montarWorker(container: Base): PecasDoWorker {
  const { env, logger, rastreador } = container;
  const agendador = new AgendadorDeJobs(env.urlDeMigracao(), logger, rastreador);
  const { destinos, tarefas } = montarEmails(container, agendador);
  const lembretes = montarLembretesDeAprovacao(container, agendador);
  const recorrencias = montarGeracaoDeRecorrencias(container);
  return {
    agendador,
    jobs: [montarConferenciaDeSaldos(container), lembretes.job, recorrencias.job],
    tarefas: [...tarefas, lembretes.tarefa, montarProcessamentoDeExtratos(container), recorrencias.tarefa],
    varreduras: [montarVarreduraDoOutbox(container, montarDestinosDoOutbox(container, agendador, destinos))],
  };
}
