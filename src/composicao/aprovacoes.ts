import type { ExecutorDeTransicao } from '../infra/transicoes/executor-de-transicao.js';
import { SolicitacoesRepository } from '../modules/aprovacoes/repositories/solicitacoes.repository.js';
import { SolicitacoesService } from '../modules/aprovacoes/services/solicitacoes.service.js';

/** O que o módulo de títulos usa das aprovações (S5.2: encerrar a pendente ao cancelar o título). */
export function montarSolicitacoes(executor: ExecutorDeTransicao): SolicitacoesService {
  return new SolicitacoesService(new SolicitacoesRepository(), executor);
}
