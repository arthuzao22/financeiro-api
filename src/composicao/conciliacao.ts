import { criteriosDeConciliacao } from '../domain/conciliacao/criterios-de-conciliacao.js';
import { PontuadorDeConciliacao } from '../domain/conciliacao/pontuador-de-conciliacao.js';
import { ConciliacaoController } from '../modules/conciliacao/controllers/conciliacao.controller.js';
import { SugestaoMapper } from '../modules/conciliacao/mappers/sugestao.mapper.js';
import { AjusteDasConsultasRepository } from '../modules/conciliacao/repositories/ajuste-das-consultas.repository.js';
import { DisputasService } from '../modules/conciliacao/services/disputas.service.js';
import { SugestoesService } from '../modules/conciliacao/services/sugestoes.service.js';
import { ListarSugestoesValidator } from '../modules/conciliacao/validators/listar-sugestoes.validator.js';
import type { Base } from './base.js';
import { montarContasParaConciliar } from './contas-financeiras.js';
import { montarLinhasPendentes } from './extratos.js';
import { montarLivroAConciliar } from './movimentacoes.js';
import { montarParcelasAConciliar } from './titulos.js';

/** /conciliacao (S7.6). */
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
  return new ConciliacaoController(sugestoes, new ListarSugestoesValidator());
}
