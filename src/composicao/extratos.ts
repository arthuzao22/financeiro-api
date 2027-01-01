import { LeitorCsv } from '../domain/extratos/csv/leitor-csv.js';
import { LeitorOfx } from '../domain/extratos/ofx/leitor-ofx.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { novoUuidV7 } from '../infra/ids/uuid-v7.js';
import type { EnfileiradorDeJobs, TarefaDaFila } from '../infra/jobs/tarefa-da-fila.js';
import type { DestinoDeEventos } from '../infra/outbox/evento-do-outbox.js';
import { OutboxPublisher } from '../infra/outbox/outbox-publisher.js';
import type { ArquivosService } from '../modules/arquivos/services/arquivos.service.js';
import {
  ImportacoesController,
  type ServicosDasImportacoes,
} from '../modules/extratos/controllers/importacoes.controller.js';
import { MapeamentosCsvController } from '../modules/extratos/controllers/mapeamentos-csv.controller.js';
import { EnfileirarProcessamento } from '../modules/extratos/eventos/enfileirar-processamento.destino.js';
import { EVENTO_IMPORTACAO_CRIADA } from '../modules/extratos/eventos/eventos-da-importacao.js';
import { EncerrarLeitura } from '../modules/extratos/jobs/encerrar-leitura.tarefa.js';
import { ProcessarExtrato } from '../modules/extratos/jobs/processar-extrato.tarefa.js';
import { ImportacaoMapper } from '../modules/extratos/mappers/importacao.mapper.js';
import { MapeamentoCsvMapper } from '../modules/extratos/mappers/mapeamento-csv.mapper.js';
import { ContagemDoExtratoRepository } from '../modules/extratos/repositories/contagem-do-extrato.repository.js';
import { ExtratoLinhasRepository } from '../modules/extratos/repositories/extrato-linhas.repository.js';
import { ImportacaoLinhasRepository } from '../modules/extratos/repositories/importacao-linhas.repository.js';
import { ImportacoesRepository } from '../modules/extratos/repositories/importacoes.repository.js';
import { LinhasPendentesRepository } from '../modules/extratos/repositories/linhas-pendentes.repository.js';
import { LinhasDoExtratoRepository } from '../modules/extratos/repositories/linhas-do-extrato.repository.js';
import { LinhasDesfeitasRepository } from '../modules/extratos/repositories/linhas-desfeitas.repository.js';
import { MapeamentosCsvRepository } from '../modules/extratos/repositories/mapeamentos-csv.repository.js';
import { PeriodosDoExtratoRepository } from '../modules/extratos/repositories/periodos-do-extrato.repository.js';
import { AcoesDaPessoa } from '../modules/extratos/services/acoes-da-pessoa.js';
import { ConfirmacaoDaImportacaoService } from '../modules/extratos/services/confirmacao-da-importacao.service.js';
import { DesistenciaDaImportacaoService } from '../modules/extratos/services/desistencia-da-importacao.service.js';
import { EncerramentoDaLeituraService } from '../modules/extratos/services/encerramento-da-leitura.service.js';
import {
  type DependenciasDasImportacoes,
  ImportacoesService,
} from '../modules/extratos/services/importacoes.service.js';
import {
  type LeitoresPorFormato,
  LeituraDoArquivo,
} from '../modules/extratos/services/leitura-do-arquivo.js';
import { LinhasDoExtratoService } from '../modules/extratos/services/linhas-do-extrato.service.js';
import { LinhasPendentesService } from '../modules/extratos/services/linhas-pendentes.service.js';
import { MapeamentoDaImportacaoService } from '../modules/extratos/services/mapeamento-da-importacao.service.js';
import { MapeamentosCsvService } from '../modules/extratos/services/mapeamentos-csv.service.js';
import { PendentesDoExtratoService } from '../modules/extratos/services/pendentes-do-extrato.service.js';
import { PreviaService } from '../modules/extratos/services/previa.service.js';
import { ProcessamentoDeExtratosService } from '../modules/extratos/services/processamento-de-extratos.service.js';
import { TransicoesDoSistema } from '../modules/extratos/services/transicoes-do-sistema.js';
import { IdDaImportacaoValidator } from '../modules/extratos/validators/id-da-importacao.validator.js';
import { IdDoMapeamentoCsvValidator } from '../modules/extratos/validators/id-do-mapeamento-csv.validator.js';
import { ListarMapeamentosCsvValidator } from '../modules/extratos/validators/listar-mapeamentos-csv.validator.js';
import { VerPreviaValidator } from '../modules/extratos/validators/ver-previa.validator.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import { montarArmazenamento, montarServicoDeArquivos } from './arquivos.js';
import type { Base } from './base.js';
import { montarContasParaExtrato } from './contas-financeiras.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarLivroAConciliar } from './movimentacoes.js';
import { montarModulosDaEmpresa } from './organizacoes.js';
import { montarExecutorDeTransicao, montarExecutorSemAuditoria } from './transicoes.js';

/** 5 novas tentativas, a partir de 30 segundos e dobrando: cobre uns 15 minutos de storage fora do ar. */
const RETENTATIVA_DO_PROCESSAMENTO = { tentativas: 5, intervaloSegundos: 30 } as const;

/** 10 novas tentativas, a partir de 1 minuto e dobrando: cerca de um dia de banco recusando a gravação. */
const RETENTATIVA_DO_ENCERRAMENTO = { tentativas: 10, intervaloSegundos: 60 } as const;

const LEITORES: LeitoresPorFormato = {
  ofx: () => new LeitorOfx(),
  csv: ({ mapeamento }) => (mapeamento === null ? null : new LeitorCsv(mapeamento)),
};

const montarLinhas = (): ImportacaoLinhasRepository => new ImportacaoLinhasRepository(() => novoUuidV7());

/** O que a pessoa faz com uma importação que já existe (S7.4), com auditoria. */
function montarAcoesDaPessoa({
  banco,
}: Pick<Base, 'banco'>): Pick<ServicosDasImportacoes, 'confirmacao' | 'desistencia'> {
  const importacoes = new ImportacoesRepository();
  const acoes = new AcoesDaPessoa({
    banco,
    importacoes,
    contas: montarContasParaExtrato(),
    modulos: montarModulosDaEmpresa({ banco }),
    vinculos: montarVinculosDaEmpresa(),
    executor: montarExecutorDeTransicao(),
    mapper: new ImportacaoMapper(),
  });
  return {
    confirmacao: new ConfirmacaoDaImportacaoService({
      acoes,
      linhas: montarLinhas(),
      extrato: new ExtratoLinhasRepository(),
    }),
    desistencia: new DesistenciaDaImportacaoService({
      acoes,
      importacoes,
      desfeitas: new LinhasDesfeitasRepository(),
      livro: montarLivroAConciliar(),
    }),
  };
}

/** Para contar as importações do dia da empresa (S7.F4). */
const relogioDaEmpresa = (): Pick<DependenciasDasImportacoes, 'fuso' | 'agora'> => ({
  fuso: new FusoDaEmpresaRepository(),
  agora: () => new Date(),
});

/** /importacoes (S7.3b). `arquivos` é a instância única da API. */
export function montarImportacoes(
  { banco }: Pick<Base, 'banco'>,
  arquivos: ArquivosService,
): ImportacoesController {
  const comum = {
    banco,
    importacoes: new ImportacoesRepository(),
    contas: montarContasParaExtrato(),
    mapper: new ImportacaoMapper(),
  };
  const importacoes = new ImportacoesService({
    ...comum,
    arquivos,
    mapeamentos: new MapeamentoDaImportacaoService(new MapeamentosCsvRepository()),
    transicoes: new TransicoesDoSistema(montarExecutorSemAuditoria()),
    ...relogioDaEmpresa(),
    outbox: new OutboxPublisher(),
    auditor: new Auditor(),
    novoId: () => novoUuidV7(),
  });
  const previa = new PreviaService({
    ...comum,
    linhas: montarLinhas(),
    extrato: new ExtratoLinhasRepository(),
    livro: montarLivroAConciliar(),
  });
  const validadores = { id: new IdDaImportacaoValidator(), previa: new VerPreviaValidator() };
  const servicos = { importacoes, previa, ...montarAcoesDaPessoa({ banco }) };
  return new ImportacoesController(servicos, validadores);
}

/** O extrato como a conciliação o usa (S7.6). */
export function montarLinhasPendentes(): LinhasPendentesService {
  return new LinhasPendentesService(new LinhasPendentesRepository());
}

/** O extrato como a consulta o mostra (S7.9b). */
export function montarLinhasDoExtrato(): LinhasDoExtratoService {
  return new LinhasDoExtratoService(new LinhasDoExtratoRepository());
}

/** O que falta conciliar no extrato (S7.9c). */
export function montarPendentesDoExtrato(): PendentesDoExtratoService {
  return new PendentesDoExtratoService(new ContagemDoExtratoRepository(), new PeriodosDoExtratoRepository());
}

/** /mapeamentos-csv (S7.5). */
export function montarMapeamentosCsv({ banco }: Pick<Base, 'banco'>): MapeamentosCsvController {
  const service = new MapeamentosCsvService({
    banco,
    mapeamentos: new MapeamentosCsvRepository(),
    contas: montarContasParaExtrato(),
    mapper: new MapeamentoCsvMapper(),
    auditor: new Auditor(),
    novoId: () => novoUuidV7(),
  });
  const validadores = { id: new IdDoMapeamentoCsvValidator(), listar: new ListarMapeamentosCsvValidator() };
  return new MapeamentosCsvController(service, validadores);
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
