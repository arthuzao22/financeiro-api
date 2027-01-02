import { Auditor } from '../infra/auditoria/auditor.js';
import { novoUuidV7 } from '../infra/ids/uuid-v7.js';
import type { Job } from '../infra/jobs/job.js';
import type { EnfileiradorDeJobs, TarefaDaFila } from '../infra/jobs/tarefa-da-fila.js';
import type { DestinoDeEventos } from '../infra/outbox/evento-do-outbox.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import { EnfileirarGeracao } from '../modules/recorrencias/eventos/enfileirar-geracao.destino.js';
import { EVENTO_A_GERAR } from '../modules/recorrencias/eventos/eventos-da-recorrencia.js';
import { GerarRecorrencias } from '../modules/recorrencias/jobs/gerar-recorrencias.job.js';
import { GerarUmaRecorrencia } from '../modules/recorrencias/jobs/gerar-uma-recorrencia.tarefa.js';
import { AvisoDeBloqueio } from '../modules/recorrencias/services/aviso-de-bloqueio.js';
import { EscritaEmRecorrenciaService } from '../modules/recorrencias/services/escrita-em-recorrencia.service.js';
import { GeracaoDeTitulosService } from '../modules/recorrencias/services/geracao-de-titulos.service.js';
import { LeituraDeRecorrencias } from '../modules/recorrencias/services/leitura-de-recorrencias.js';
import { VisaoDeRecorrencias } from '../modules/recorrencias/services/visao-de-recorrencias.js';
import type { Base } from './base.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarServicoDeNotificacoes } from './notificacoes.js';
import { montarRepositoriosDeRecorrencias } from './recorrencias.js';
import { montarTitulosDoWorker } from './titulos.js';
import { montarExecutorDeTransicao } from './transicoes.js';

/** 3 novas tentativas, a partir de 1 minuto e dobrando; depois, o job do dia seguinte gera. */
const RETENTATIVA_DE_UMA = { tentativas: 3, intervaloSegundos: 60 } as const;
const RECORRENCIAS_POR_PAGINA = 500;

/** O job diário e a tarefa de uma recorrência, sobre o mesmo caso de uso (S8.4). */
export interface GeracaoDeRecorrencias {
  readonly job: Job;
  readonly tarefa: TarefaDaFila;
}

/** As peças que os testes trocam. */
export interface OpcoesDaGeracao {
  readonly agora?: () => Date;
  readonly pagina?: number;
}

function montarServico({ banco }: Pick<Base, 'banco'>, agora: () => Date): GeracaoDeTitulosService {
  const repositorios = montarRepositoriosDeRecorrencias();
  const leitura = new LeituraDeRecorrencias(repositorios);
  const vinculos = montarVinculosDaEmpresa();
  return new GeracaoDeTitulosService({
    ...repositorios,
    banco,
    vinculos,
    escrita: new EscritaEmRecorrenciaService({ ...repositorios, leitura, auditor: new Auditor() }),
    visao: new VisaoDeRecorrencias({ fuso: new FusoDaEmpresaRepository(), agora }),
    titulos: montarTitulosDoWorker({ banco }, agora),
    executor: montarExecutorDeTransicao(),
    aviso: new AvisoDeBloqueio({ vinculos, notificacoes: montarServicoDeNotificacoes({ banco }) }),
    novoId: () => novoUuidV7(),
  });
}

export function montarGeracaoDeRecorrencias(
  base: Pick<Base, 'banco' | 'logger' | 'rastreador'>,
  { agora = () => new Date(), pagina = RECORRENCIAS_POR_PAGINA }: OpcoesDaGeracao = {},
): GeracaoDeRecorrencias {
  const geracao = montarServico(base, agora);
  const { banco, logger, rastreador } = base;
  const { recorrencias } = montarRepositoriosDeRecorrencias();
  return {
    job: new GerarRecorrencias({ banco, logger, rastreador, recorrencias, geracao, agora, pagina }),
    tarefa: new GerarUmaRecorrencia(geracao, RETENTATIVA_DE_UMA),
  };
}

/** `recorrencia.a_gerar` vira tarefa: entra no mapa por tipo do worker. */
export function montarDestinosDeRecorrencia(fila: EnfileiradorDeJobs): [string, DestinoDeEventos][] {
  return [[EVENTO_A_GERAR, new EnfileirarGeracao(fila)]];
}
