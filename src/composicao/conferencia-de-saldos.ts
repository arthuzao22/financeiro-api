import type { Job } from '../infra/jobs/job.js';
import { CadastroRepository } from '../modules/cadastro/repositories/cadastro.repository.js';
import {
  type AdminsDaPlataforma,
  AvisoDeDivergencia,
} from '../modules/movimentacoes/jobs/aviso-de-divergencia.js';
import { ConferirSaldos } from '../modules/movimentacoes/jobs/conferir-saldos.job.js';
import { ConferenciaDeSaldosRepository } from '../modules/movimentacoes/repositories/conferencia-de-saldos.repository.js';
import type { Base } from './base.js';
import { montarServicoDeNotificacoes } from './notificacoes.js';

/** As peças que os testes trocam. */
export interface OpcoesDaConferencia {
  readonly agora?: () => Date;
  readonly admins?: AdminsDaPlataforma;
}

/** Worker: o job diário `saldos.conferir` (S6.10). */
export function montarConferenciaDeSaldos(
  base: Pick<Base, 'banco' | 'logger' | 'rastreador'>,
  opcoes: OpcoesDaConferencia = {},
): Job {
  const { banco, logger, rastreador } = base;
  const { agora = () => new Date(), admins = new CadastroRepository() } = opcoes;
  return new ConferirSaldos({
    banco,
    conferencia: new ConferenciaDeSaldosRepository(),
    aviso: new AvisoDeDivergencia({ admins, notificacoes: montarServicoDeNotificacoes(base) }),
    logger,
    rastreador,
    agora,
  });
}
