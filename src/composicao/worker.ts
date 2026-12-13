import { AgendadorDeJobs } from '../infra/jobs/agendador-de-jobs.js';
import type { Job } from '../infra/jobs/job.js';
import { type ControleDaVarredura, VarreduraPeriodica } from '../infra/jobs/varredura-periodica.js';
import { DespachanteDoOutbox } from '../infra/outbox/despachante-do-outbox.js';
import { DestinoNoLog } from '../infra/outbox/destino-no-log.js';
import { OutboxRepository } from '../infra/outbox/outbox.repository.js';
import type { Base } from './base.js';

const INTERVALO_OUTBOX_MS = 1000;

/** Peças do processo `npm run worker`: jobs agendados (pg-boss) e varreduras curtas. */
export interface PecasDoWorker {
  readonly agendador: AgendadorDeJobs;
  /** Cada `*.job.ts` registrado aqui; vazio até a primeira sprint com job (S0.9: sem jobs). */
  readonly jobs: readonly Job[];
  readonly varreduras: readonly VarreduraPeriodica[];
}

/**
 * Esvazia o outbox enquanto houver evento entregue; parado, confere de novo a cada segundo. Uma
 * falha no lote encerra a rodada (o evento volta no próximo intervalo, sem queimar tentativas em
 * sequência), e `parar()` interrompe entre um lote e outro. O destino é o log até existir
 * consumidor real (tempo real e notificações).
 */
function montarVarreduraDoOutbox({ banco, logger, rastreador }: Base): VarreduraPeriodica {
  const despachante = new DespachanteDoOutbox({
    banco,
    outbox: new OutboxRepository(),
    destino: new DestinoNoLog(logger),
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

/** Só a `Base`: o worker não monta rotas, limitadores nem o Valkey da API. */
export function montarWorker(container: Base): PecasDoWorker {
  const { env, logger, rastreador } = container;
  return {
    agendador: new AgendadorDeJobs(env.urlDeMigracao(), logger, rastreador),
    jobs: [],
    varreduras: [montarVarreduraDoOutbox(container)],
  };
}
