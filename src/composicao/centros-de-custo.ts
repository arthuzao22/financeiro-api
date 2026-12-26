import { ConferenciaDoCentroDeCusto } from '../domain/centros-de-custo/conferencia-do-centro-de-custo.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { CentrosDeCustoController } from '../modules/centros-de-custo/controllers/centros-de-custo.controller.js';
import { CentroDeCustoMapper } from '../modules/centros-de-custo/mappers/centro-de-custo.mapper.js';
import { CentrosDeCustoRepository } from '../modules/centros-de-custo/repositories/centros-de-custo.repository.js';
import { CentrosDeCustoService } from '../modules/centros-de-custo/services/centros-de-custo.service.js';
import { CentrosParaLancamentoService } from '../modules/centros-de-custo/services/centros-para-lancamento.service.js';
import { IdDoCentroDeCustoValidator } from '../modules/centros-de-custo/validators/id-do-centro-de-custo.validator.js';
import { ListarCentrosDeCustoValidator } from '../modules/centros-de-custo/validators/listar-centros-de-custo.validator.js';
import { montarAlcanceDasRegras } from './aprovacoes.js';
import type { Base } from './base.js';

/** O centro de custo de uma tarifa, rendimento ou ajuste, conferido e travado (S6.8). */
export function montarCentrosParaLancamento(): CentrosParaLancamentoService {
  return new CentrosParaLancamentoService(new CentrosDeCustoRepository());
}

/** /centros-custo (S3.7): centros de custo da empresa ativa. */
export function montarCentrosDeCusto(base: Pick<Base, 'banco'>): CentrosDeCustoController {
  const service = new CentrosDeCustoService({
    banco: base.banco,
    centros: new CentrosDeCustoRepository(),
    conferencia: new ConferenciaDoCentroDeCusto(),
    alcance: montarAlcanceDasRegras(),
    mapper: new CentroDeCustoMapper(),
    auditor: new Auditor(),
  });
  return new CentrosDeCustoController(service, {
    id: new IdDoCentroDeCustoValidator(),
    listar: new ListarCentrosDeCustoValidator(),
  });
}
