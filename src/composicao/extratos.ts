import { LeitorOfx } from '../domain/extratos/ofx/leitor-ofx.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { novoUuidV7 } from '../infra/ids/uuid-v7.js';
import type { EnfileiradorDeJobs, TarefaDaFila } from '../infra/jobs/tarefa-da-fila.js';
import type { DestinoDeEventos } from '../infra/outbox/evento-do-outbox.js';
import { OutboxPublisher } from '../infra/outbox/outbox-publisher.js';
import type { ArquivosService } from '../modules/arquivos/services/arquivos.service.js';
import { ImportacoesController } from '../modules/extratos/controllers/importacoes.controller.js';
import { EnfileirarProcessamento } from '../modules/extratos/eventos/enfileirar-processamento.destino.js';
import { EVENTO_IMPORTACAO_CRIADA } from '../modules/extratos/eventos/eventos-da-importacao.js';
import { EncerrarLeitura } from '../modules/extratos/jobs/encerrar-leitura.tarefa.js';
import { ProcessarExtrato } from '../modules/extratos/jobs/processar-extrato.tarefa.js';
import { ImportacaoMapper } from '../modules/extratos/mappers/importacao.mapper.js';
import { ExtratoLinhasRepository } from '../modules/extratos/repositories/extrato-linhas.repository.js';
import { ImportacaoLinhasRepository } from '../modules/extratos/repositories/importacao-linhas.repository.js';
import { ImportacoesRepository } from '../modules/extratos/repositories/importacoes.repository.js';
import { EncerramentoDaLeituraService } from '../modules/extratos/services/encerramento-da-leitura.service.js';
import { ImportacoesService } from '../modules/extratos/services/importacoes.service.js';
import {
  type LeitoresPorFormato,
  LeituraDoArquivo,
} from '../modules/extratos/services/leitura-do-arquivo.js';
import { PreviaService } from '../modules/extratos/services/previa.service.js';
import { ProcessamentoDeExtratosService } from '../modules/extratos/services/processamento-de-extratos.service.js';
import { TransicoesDoSistema } from '../modules/extratos/services/transicoes-do-sistema.js';
import { IdDaImportacaoValidator } from '../modules/extratos/validators/id-da-importacao.validator.js';
import { VerPreviaValidator } from '../modules/extratos/validators/ver-previa.validator.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import { montarArmazenamento, montarServicoDeArquivos } from './arquivos.js';
import type { Base } from './base.js';
import { montarContasParaExtrato } from './contas-financeiras.js';
import { montarExecutorSemAuditoria } from './transicoes.js';

/** 5 novas tentativas, a partir de 30 segundos e dobrando: cobre uns 15 minutos de storage fora do ar. */
const RETENTATIVA_DO_PROCESSAMENTO = { tentativas: 5, intervaloSegundos: 30 } as const;

/** 10 novas tentativas, a partir de 1 minuto e dobrando: cerca de um dia de banco recusando a gravação. */
const RETENTATIVA_DO_ENCERRAMENTO = { tentativas: 10, intervaloSegundos: 60 } as const;

const LEITORES: LeitoresPorFormato = { ofx: () => new LeitorOfx() };

const montarLinhas = (): ImportacaoLinhasRepository => new ImportacaoLinhasRepository(() => novoUuidV7());

/** /importacoes (S7.3b). `arquivos` é a instância única da API. */
export function montarImportacoes(
  { banco }: Pick<Base, 'banco'>,
  arquivos: ArquivosService,
): ImportacoesController {
  const mapper = new ImportacaoMapper();
  const comum = {
    banco,
    importacoes: new ImportacoesRepository(),
    contas: montarContasParaExtrato(),
    mapper,
  };
  const importacoes = new ImportacoesService({
    ...comum,
    arquivos,
    transicoes: new TransicoesDoSistema(montarExecutorSemAuditoria()),
    outbox: new OutboxPublisher(),
    auditor: new Auditor(),
    novoId: () => novoUuidV7(),
  });
  const previa = new PreviaService({
    ...comum,
    linhas: montarLinhas(),
    extrato: new ExtratoLinhasRepository(),
  });
  const validadores = { id: new IdDaImportacaoValidator(), previa: new VerPreviaValidator() };
  return new ImportacoesController({ importacoes, previa }, validadores);
}

/** `importacao.criada` vira job: entra no mapa por tipo do worker. */
export function montarDestinosDeExtrato(fila: EnfileiradorDeJobs): [string, DestinoDeEventos][] {
  return [[EVENTO_IMPORTACAO_CRIADA, new EnfileirarProcessamento(fila)]];
}

/** Job `extratos.processar`, no worker, com o `extratos.encerrar` de quando as tentativas acabam. Os testes passam o serviço de arquivos com o storage em memória. */
export function montarProcessamentoDeExtratos(
  base: Pick<Base, 'banco' | 'logger' | 'env'>,
  arquivos: ArquivosService = montarServicoDeArquivos(base, montarArmazenamento(base)),
): TarefaDaFila {
  const comum = {
    banco: base.banco,
    importacoes: new ImportacoesRepository(),
    contas: montarContasParaExtrato(),
    transicoes: new TransicoesDoSistema(montarExecutorSemAuditoria()),
  };
  const processamento = new ProcessamentoDeExtratosService({
    ...comum,
    linhas: montarLinhas(),
    extrato: new ExtratoLinhasRepository(),
    fuso: new FusoDaEmpresaRepository(),
    leitura: new LeituraDoArquivo(arquivos, LEITORES),
    agora: () => new Date(),
  });
  const encerrar = new EncerrarLeitura(new EncerramentoDaLeituraService(comum), RETENTATIVA_DO_ENCERRAMENTO);
  return new ProcessarExtrato(processamento, RETENTATIVA_DO_PROCESSAMENTO, encerrar);
}
