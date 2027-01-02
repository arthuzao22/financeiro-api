import { Auditor } from '../infra/auditoria/auditor.js';
import { novoUuidV7 } from '../infra/ids/uuid-v7.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import { RecorrenciasController } from '../modules/recorrencias/controllers/recorrencias.controller.js';
import { RecorrenciaMapper } from '../modules/recorrencias/mappers/recorrencia.mapper.js';
import { RecorrenciaRateiosRepository } from '../modules/recorrencias/repositories/recorrencia-rateios.repository.js';
import { RecorrenciaValoresRepository } from '../modules/recorrencias/repositories/recorrencia-valores.repository.js';
import { RecorrenciasRepository } from '../modules/recorrencias/repositories/recorrencias.repository.js';
import { ConsultaDeRecorrenciasService } from '../modules/recorrencias/services/consulta-de-recorrencias.service.js';
import { LeituraDeRecorrencias } from '../modules/recorrencias/services/leitura-de-recorrencias.js';
import { RecorrenciasService } from '../modules/recorrencias/services/recorrencias.service.js';
import { IdDaRecorrenciaValidator } from '../modules/recorrencias/validators/id-da-recorrencia.validator.js';
import { ListarRecorrenciasValidator } from '../modules/recorrencias/validators/listar-recorrencias.validator.js';
import type { Base } from './base.js';
import { montarConferenciaDeReferencias } from './titulos.js';

/** /recorrencias da empresa ativa (S8.3). */
export function montarRecorrencias({ banco }: Pick<Base, 'banco'>): RecorrenciasController {
  const repositorios = {
    recorrencias: new RecorrenciasRepository(),
    rateios: new RecorrenciaRateiosRepository(),
    valores: new RecorrenciaValoresRepository(),
  };
  const comum = { banco, leitura: new LeituraDeRecorrencias(repositorios), mapper: new RecorrenciaMapper() };
  const recorrencias = new RecorrenciasService({
    ...repositorios,
    ...comum,
    referencias: montarConferenciaDeReferencias(),
    fuso: new FusoDaEmpresaRepository(),
    auditor: new Auditor(),
    agora: () => new Date(),
    novoId: () => novoUuidV7(),
  });
  return new RecorrenciasController(
    { recorrencias, consulta: new ConsultaDeRecorrenciasService(comum) },
    { id: new IdDaRecorrenciaValidator(), listar: new ListarRecorrenciasValidator() },
  );
}
