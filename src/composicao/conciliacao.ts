import { criteriosDeConciliacao } from '../domain/conciliacao/criterios-de-conciliacao.js';
import { PontuadorDeConciliacao } from '../domain/conciliacao/pontuador-de-conciliacao.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { novoUuidV7 } from '../infra/ids/uuid-v7.js';
import { ConciliacaoController } from '../modules/conciliacao/controllers/conciliacao.controller.js';
import { ConciliacaoMapper } from '../modules/conciliacao/mappers/conciliacao.mapper.js';
import { SugestaoMapper } from '../modules/conciliacao/mappers/sugestao.mapper.js';
import { AjusteDasConsultasRepository } from '../modules/conciliacao/repositories/ajuste-das-consultas.repository.js';
import { ConciliacoesRepository } from '../modules/conciliacao/repositories/conciliacoes.repository.js';
import { ConciliacoesService } from '../modules/conciliacao/services/conciliacoes.service.js';
import { ConferenciaDaConciliacao } from '../modules/conciliacao/services/conferencia-da-conciliacao.js';
import { DisputasService } from '../modules/conciliacao/services/disputas.service.js';
import { SugestoesService } from '../modules/conciliacao/services/sugestoes.service.js';
import { ListarSugestoesValidator } from '../modules/conciliacao/validators/listar-sugestoes.validator.js';
import type { Base } from './base.js';
import { montarContasParaConciliar } from './contas-financeiras.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarLinhasPendentes } from './extratos.js';
import { montarLivroAConciliar } from './movimentacoes.js';
import { montarModulosDaEmpresa } from './organizacoes.js';
import { montarParcelasAConciliar } from './titulos.js';

/** Conciliar (S7.7a). Quem precisa saber se há conciliação pergunta ao livro ou ao extrato, nunca a este módulo. */
function montarConciliacoes({ banco }: Pick<Base, 'banco'>): ConciliacoesService {
  const conferencia = new ConferenciaDaConciliacao({
    contas: montarContasParaConciliar(),
    extrato: montarLinhasPendentes(),
    livro: montarLivroAConciliar(),
  });
  return new ConciliacoesService({
    banco,
    conferencia,
    conciliacoes: new ConciliacoesRepository(() => novoUuidV7()),
    modulos: montarModulosDaEmpresa({ banco }),
    vinculos: montarVinculosDaEmpresa(),
    auditor: new Auditor(),
    mapper: new ConciliacaoMapper(),
    novoId: () => novoUuidV7(),
  });
}

/** /conciliacao (S7.6, S7.7a). */
export function montarConciliacao({ banco }: Pick<Base, 'banco'>): ConciliacaoController {
  const criterios = criteriosDeConciliacao();
  const extrato = montarLinhasPendentes();
  const sugestoes = new SugestoesService({
    banco,
    ajuste: new AjusteDasConsultasRepository(),
    contas: montarContasParaConciliar(),
    extrato,
    disputas: new DisputasService({
      extrato,
      livro: montarLivroAConciliar(),
      parcelas: montarParcelasAConciliar(),
    }),
    pontuador: new PontuadorDeConciliacao(criterios),
    mapper: new SugestaoMapper(criterios),
  });
  const servicos = { sugestoes, conciliacoes: montarConciliacoes({ banco }) };
  return new ConciliacaoController(servicos, new ListarSugestoesValidator());
}
