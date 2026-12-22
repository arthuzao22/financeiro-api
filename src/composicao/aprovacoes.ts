import { Auditor } from '../infra/auditoria/auditor.js';
import type { ExecutorDeTransicao } from '../infra/transicoes/executor-de-transicao.js';
import { RegrasDeAprovacaoController } from '../modules/aprovacoes/controllers/regras-de-aprovacao.controller.js';
import { RegraDeAprovacaoMapper } from '../modules/aprovacoes/mappers/regra-de-aprovacao.mapper.js';
import { DestinosDaRegraRepository } from '../modules/aprovacoes/repositories/destinos-da-regra.repository.js';
import { RegrasDeAprovacaoRepository } from '../modules/aprovacoes/repositories/regras-de-aprovacao.repository.js';
import { SolicitacoesRepository } from '../modules/aprovacoes/repositories/solicitacoes.repository.js';
import { ReferenciasDasRegrasService } from '../modules/aprovacoes/services/referencias-das-regras.service.js';
import { RegrasDeAprovacaoService } from '../modules/aprovacoes/services/regras-de-aprovacao.service.js';
import { SolicitacoesService } from '../modules/aprovacoes/services/solicitacoes.service.js';
import { IdDaRegraDeAprovacaoValidator } from '../modules/aprovacoes/validators/id-da-regra-de-aprovacao.validator.js';
import { ListarRegrasDeAprovacaoValidator } from '../modules/aprovacoes/validators/listar-regras-de-aprovacao.validator.js';
import type { Base } from './base.js';
import { montarVinculosDaEmpresa } from './equipe.js';

/** O que o módulo de títulos usa das aprovações (S5.2: encerrar a pendente ao cancelar o título). */
export function montarSolicitacoes(executor: ExecutorDeTransicao): SolicitacoesService {
  return new SolicitacoesService(new SolicitacoesRepository(), executor);
}

/** /aprovacoes/regras (S5.3): a alçada da empresa ativa. */
export function montarRegrasDeAprovacao(base: Pick<Base, 'banco'>): RegrasDeAprovacaoController {
  const service = new RegrasDeAprovacaoService({
    banco: base.banco,
    regras: new RegrasDeAprovacaoRepository(),
    referencias: new ReferenciasDasRegrasService(new DestinosDaRegraRepository(), montarVinculosDaEmpresa()),
    mapper: new RegraDeAprovacaoMapper(),
    auditor: new Auditor(),
  });
  return new RegrasDeAprovacaoController(service, {
    id: new IdDaRegraDeAprovacaoValidator(),
    listar: new ListarRegrasDeAprovacaoValidator(),
  });
}
