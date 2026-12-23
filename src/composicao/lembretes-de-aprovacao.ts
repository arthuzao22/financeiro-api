import type { Job } from '../infra/jobs/job.js';
import type { EnfileiradorDeJobs, TarefaDaFila } from '../infra/jobs/tarefa-da-fila.js';
import { CartaDeLembrete } from '../modules/aprovacoes/emails/carta-de-lembrete.js';
import { AvisoSemAprovador } from '../modules/aprovacoes/eventos/aviso-sem-aprovador.js';
import { ConferirNiveis } from '../modules/aprovacoes/jobs/conferir-niveis.js';
import { EnviarLembrete } from '../modules/aprovacoes/jobs/enviar-lembrete.tarefa.js';
import { LembrarAprovacoes } from '../modules/aprovacoes/jobs/lembrar-aprovacoes.job.js';
import { PedirLembretes } from '../modules/aprovacoes/jobs/pedir-lembretes.js';
import { CentralDeAprovacoesRepository } from '../modules/aprovacoes/repositories/central-de-aprovacoes.repository.js';
import { LembretesRepository } from '../modules/aprovacoes/repositories/lembretes.repository.js';
import { montarGravadorDeAvisos } from './avisos-de-aprovacao.js';
import type { Base } from './base.js';
import { montarEnviador } from './enviador-de-email.js';
import { montarVinculosDaEmpresa } from './equipe.js';

/** 3 novas tentativas, a partir de 5 minutos e dobrando: cobre uma queda curta do SMTP no mesmo dia. */
const RETENTATIVA_DO_LEMBRETE = { tentativas: 3, intervaloSegundos: 300 } as const;

/** O resumo diário (S5.6e): o job agendado e a tarefa que envia. */
export interface LembretesDeAprovacao {
  readonly job: Job;
  readonly tarefa: TarefaDaFila;
}

/** As peças que os testes trocam. */
export interface OpcoesDosLembretes {
  readonly agora?: () => Date;
  readonly enviador?: ReturnType<typeof montarEnviador>;
}

export function montarLembretesDeAprovacao(
  base: Base,
  fila: EnfileiradorDeJobs,
  opcoes: OpcoesDosLembretes = {},
): LembretesDeAprovacao {
  const { banco, logger, rastreador, env } = base;
  const { agora = () => new Date(), enviador = montarEnviador(base) } = opcoes;
  const lembretes = new LembretesRepository();
  const leitura = {
    banco,
    central: new CentralDeAprovacoesRepository(),
    vinculos: montarVinculosDaEmpresa(),
  };
  const gravador = montarGravadorDeAvisos(base);
  const job = new LembrarAprovacoes({
    banco,
    lembretes,
    pedidos: new PedirLembretes({ ...leitura, fila }),
    conferencia: new ConferirNiveis({ banco, lembretes, gravador, semAprovador: new AvisoSemAprovador() }),
    logger,
    rastreador,
    agora,
  });
  const carta = new CartaDeLembrete(env.valores.WEB_ORIGEM);
  const retentativa = RETENTATIVA_DO_LEMBRETE;
  const tarefa = new EnviarLembrete({ ...leitura, lembretes, carta, enviador, retentativa, agora });
  return { job, tarefa };
}
