import { Auditor } from '../infra/auditoria/auditor.js';
import { novoUuidV7 } from '../infra/ids/uuid-v7.js';
import { OutboxPublisher } from '../infra/outbox/outbox-publisher.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import {
  RecorrenciasController,
  type ServicosDeRecorrencias,
} from '../modules/recorrencias/controllers/recorrencias.controller.js';
import { RecorrenciaMapper } from '../modules/recorrencias/mappers/recorrencia.mapper.js';
import { RecorrenciaGeracoesRepository } from '../modules/recorrencias/repositories/recorrencia-geracoes.repository.js';
import { RecorrenciaRateiosRepository } from '../modules/recorrencias/repositories/recorrencia-rateios.repository.js';
import { RecorrenciaValoresRepository } from '../modules/recorrencias/repositories/recorrencia-valores.repository.js';
import { RecorrenciasRepository } from '../modules/recorrencias/repositories/recorrencias.repository.js';
import { ConsultaDeRecorrenciasService } from '../modules/recorrencias/services/consulta-de-recorrencias.service.js';
import { EdicaoDeRecorrenciaService } from '../modules/recorrencias/services/edicao-de-recorrencia.service.js';
import { EscritaEmRecorrenciaService } from '../modules/recorrencias/services/escrita-em-recorrencia.service.js';
import { EstadosDaRecorrenciaService } from '../modules/recorrencias/services/estados-da-recorrencia.service.js';
import {
  LeituraDeRecorrencias,
  type RepositoriosDaRecorrencia,
} from '../modules/recorrencias/services/leitura-de-recorrencias.js';
import { PedidoDeGeracao } from '../modules/recorrencias/services/pedido-de-geracao.js';
import { ProximaDataDaRecorrenciaService } from '../modules/recorrencias/services/proxima-data-da-recorrencia.service.js';
import { RecorrenciasService } from '../modules/recorrencias/services/recorrencias.service.js';
import {
  type DependenciasDosValores,
  ValoresDaRecorrenciaService,
} from '../modules/recorrencias/services/valores-da-recorrencia.service.js';
import { VisaoDeRecorrencias } from '../modules/recorrencias/services/visao-de-recorrencias.js';
import { IdDaRecorrenciaValidator } from '../modules/recorrencias/validators/id-da-recorrencia.validator.js';
import { IdDoValorValidator } from '../modules/recorrencias/validators/id-do-valor.validator.js';
import { ListarRecorrenciasValidator } from '../modules/recorrencias/validators/listar-recorrencias.validator.js';
import { ListarTitulosGeradosValidator } from '../modules/recorrencias/validators/listar-titulos-gerados.validator.js';
import type { Base } from './base.js';
import { montarConferenciaDeReferencias } from './titulos.js';
import { montarExecutorDeTransicao } from './transicoes.js';

export function montarRepositoriosDeRecorrencias(): Pick<DependenciasDosValores, 'geracoes'> &
  RepositoriosDaRecorrencia {
  return {
    recorrencias: new RecorrenciasRepository(),
    rateios: new RecorrenciaRateiosRepository(),
    valores: new RecorrenciaValoresRepository(),
    geracoes: new RecorrenciaGeracoesRepository(),
  };
}

function montarServicos({ banco, logger }: Pick<Base, 'banco' | 'logger'>): ServicosDeRecorrencias {
  const repositorios = montarRepositoriosDeRecorrencias();
  const leitura = new LeituraDeRecorrencias(repositorios);
  const auditor = new Auditor();
  const comum = {
    ...repositorios,
    banco,
    leitura,
    auditor,
    logger,
    mapper: new RecorrenciaMapper(),
    escrita: new EscritaEmRecorrenciaService({ recorrencias: repositorios.recorrencias, leitura, auditor }),
    referencias: montarConferenciaDeReferencias(),
    executor: montarExecutorDeTransicao(),
    visao: new VisaoDeRecorrencias({ fuso: new FusoDaEmpresaRepository(), agora: () => new Date() }),
    geracao: new PedidoDeGeracao(new OutboxPublisher()),
    novoId: () => novoUuidV7(),
  };
  return {
    recorrencias: new RecorrenciasService(comum),
    edicao: new EdicaoDeRecorrenciaService(comum),
    valores: new ValoresDaRecorrenciaService(comum),
    estados: new EstadosDaRecorrenciaService(comum),
    proximaData: new ProximaDataDaRecorrenciaService(comum),
    consulta: new ConsultaDeRecorrenciasService(comum),
  };
}

/** /recorrencias da empresa ativa (S8.3). */
export function montarRecorrencias(base: Pick<Base, 'banco' | 'logger'>): RecorrenciasController {
  return new RecorrenciasController(montarServicos(base), {
    id: new IdDaRecorrenciaValidator(),
    valor: new IdDoValorValidator(),
    listar: new ListarRecorrenciasValidator(),
    listarTitulos: new ListarTitulosGeradosValidator(),
  });
}
