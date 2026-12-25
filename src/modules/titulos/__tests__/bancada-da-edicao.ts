import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Competencia } from '../../../domain/valores/competencia.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Percentual } from '../../../domain/valores/percentual.js';
import { Auditor, type RegistroDeAuditoria } from '../../../infra/auditoria/auditor.js';
import { Banco } from '../../../infra/db/banco.js';
import { criarLogger } from '../../../infra/logger.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { EstadoRepository } from '../../../infra/transicoes/estado.repository.js';
import { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import { TABELAS_COM_ESTADO } from '../../../infra/transicoes/tabelas-com-estado.js';
import { ConjuntoDeRegras } from '../../../shared/validators/conjunto-de-regras.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import type { RegraGravada } from '../../aprovacoes/repositories/regras-de-aprovacao.repository.js';
import { SolicitacoesRepository } from '../../aprovacoes/repositories/solicitacoes.repository.js';
import type { ConsultaDaAlcada, ResultadoDaAlcada } from '../../aprovacoes/services/alcada.service.js';
import { RegistroDaAbertura } from '../../aprovacoes/services/registro-da-abertura.js';
import { SolicitacoesService } from '../../aprovacoes/services/solicitacoes.service.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { TituloMapper } from '../mappers/titulo.mapper.js';
import { ParcelasRepository, type ParcelaExistente } from '../repositories/parcelas.repository.js';
import { RateiosRepository } from '../repositories/rateios.repository.js';
import {
  TitulosRepository,
  type AlteracaoDoTitulo,
  type DadosDoTitulo,
} from '../repositories/titulos.repository.js';
import { AlcadaDaEdicaoService } from '../services/alcada-da-edicao.service.js';
import { DuplicidadeDeTituloService } from '../services/duplicidade-de-titulo.service.js';
import { EdicaoDeTituloService } from '../services/edicao-de-titulo.service.js';

/**
 * O `EdicaoDeTituloService` com as peças reais (executor, máquinas, solicitações) e só os repositórios
 * falsos, em memória. `passos` guarda a ordem das escritas, que os gatilhos do banco cobram.
 */

export const T1 = new Date('2026-12-20T12:00:00Z');

export const REGRA: RegraGravada = {
  id: 'r1',
  nome: 'R1',
  prioridade: 0,
  ativo: true,
  tipoTitulo: 'pagar',
  valorMinimo: Dinheiro.deTexto('5000.00'),
  valorMaximo: null,
  categoriaIds: [],
  centroDeCustoIds: [],
  niveis: [{ ordem: 1, aprovacoesMinimas: 1, usuarioIds: ['ana'], papel: null }],
  versao: 1,
};

/** Base do parecer: a pagar, R$ 9.000,00 em 10/04/2027, 100% Aluguel, criado por Caio. */
export function titulo(campos: Partial<DadosDoTitulo> = {}): DadosDoTitulo {
  const zero = Percentual.deTexto('0');
  const total = Dinheiro.deTexto('9000.00');
  return {
    id: 'titulo',
    tipo: 'pagar',
    status: 'aberto',
    pessoa: { id: 'fornecedor', nome: 'Fornecedor' },
    descricao: 'Aluguel',
    documentoNumero: null,
    linhaDigitavel: null,
    competencia: Competencia.deTexto('2027-03'),
    valorTotal: total,
    criadoPor: 'caio',
    aprovadoEm: null,
    dadosDePagamentoMudaram: false,
    canceladoMotivo: null,
    criadoEm: T1,
    versao: 3,
    parcelas: [
      {
        id: 'p1',
        numero: 1,
        valor: total,
        valorBaixado: Dinheiro.zero(),
        vencimento: DataDeNegocio.deTexto('2027-04-10'),
        dataProgramada: null,
        contaPrevistaId: null,
        status: 'aberta',
        multa: zero,
        jurosAoMes: zero,
        desconto: Dinheiro.zero(),
        descontoAte: null,
        excesso: { tetoAprovado: null, pendente: null },
        versao: 1,
      },
    ],
    baixas: [],
    rateio: [
      {
        categoriaId: 'aluguel',
        centroDeCustoId: null,
        valor: total,
        percentual: Percentual.deTexto('100'),
        natureza: 'despesa',
      },
    ],
    anexos: [],
    notaFiscal: null,
    aprovacao: null,
    ...campos,
  };
}

export interface Bancada {
  readonly service: EdicaoDeTituloService;
  readonly ator: Ator;
  readonly passos: readonly string[];
  readonly auditorias: readonly RegistroDeAuditoria[];
  readonly alteracoes: readonly AlteracaoDoTitulo[];
  readonly consultas: readonly ConsultaDaAlcada[];
  /** As linhas do log, como saem do pino. */
  readonly logs: readonly string[];
}

export interface Cenario {
  readonly antes: DadosDoTitulo;
  readonly alcada: ResultadoDaAlcada;
  readonly existentes?: readonly ParcelaExistente[];
  /** Ids dos pedidos de excesso pendentes do título. */
  readonly excessos?: readonly string[];
  /** O UPDATE do título falha com este erro. */
  readonly recusaDoBanco?: Error;
}

interface Diario {
  dados: DadosDoTitulo;
  readonly passos: string[];
  readonly auditorias: RegistroDeAuditoria[];
  readonly alteracoes: AlteracaoDoTitulo[];
}

function anotar(diario: Diario, passo: string): Promise<void> {
  diario.passos.push(passo);
  return Promise.resolve();
}

function auditorDe(diario: Diario): Auditor {
  const auditor = new Auditor();
  auditor.registrar = async (_tx, registro) => {
    diario.auditorias.push(registro);
    return anotar(diario, registro.acao);
  };
  auditor.registrarLote = async (_tx, registros) => {
    diario.auditorias.push(...registros);
    for (const { acao } of registros) await anotar(diario, acao);
  };
  return auditor;
}

function titulosDe(diario: Diario): TitulosRepository {
  const titulos = new TitulosRepository();
  titulos.travar = async () => Promise.resolve(diario.dados);
  titulos.obterCompleto = async () => Promise.resolve(diario.dados);
  titulos.atualizar = async (_tx, alteracao) => {
    const { editorSensivel, valorTotal, versaoLida } = alteracao;
    const { aprovadoEm } = diario.dados;
    diario.alteracoes.push(alteracao);
    diario.dados = {
      ...diario.dados,
      valorTotal,
      versao: versaoLida + 1,
      aprovadoEm: editorSensivel === null ? aprovadoEm : null,
    };
    await anotar(diario, 'UPDATE titulos');
    return true;
  };
  return titulos;
}

function parcelasDe(diario: Diario, existentes: readonly ParcelaExistente[]): ParcelasRepository {
  const parcelas = new ParcelasRepository();
  parcelas.travarDoTitulo = async () =>
    Promise.resolve(diario.dados.parcelas.map(({ id, versao }) => ({ id, versao, comBaixa: false })));
  parcelas.possiveisDuplicidades = async () => Promise.resolve([...existentes]);
  parcelas.atualizarLote = async (_tx, lote) => {
    await anotar(diario, 'UPDATE parcelas');
    return lote.parcelas.length;
  };
  parcelas.inserirLote = async () => anotar(diario, 'INSERT parcelas');
  parcelas.conferirNumeroUnico = async () => anotar(diario, 'número único');
  return parcelas;
}

function rateiosDe(diario: Diario): RateiosRepository {
  const rateios = new RateiosRepository();
  rateios.apagarDoTitulo = async () => anotar(diario, 'DELETE rateio');
  rateios.inserirLote = async () => anotar(diario, 'INSERT rateio');
  return rateios;
}

/** O executor real sobre um estado em memória: a versão do título vale; o resto está na versão 1. */
function executorDe(diario: Diario, auditor: Auditor): ExecutorDeTransicao {
  const estados = new EstadoRepository(TABELAS_COM_ESTADO);
  const status = { titulos: diario.dados.status, parcelas: 'aberta', solicitacoes_aprovacao: 'pendente' };
  const porTabela = new Map<string, string>(Object.entries(status));
  estados.lerStatus = async (_tx, { tabela }) =>
    Promise.resolve({
      status: porTabela.get(tabela) ?? '',
      organizacaoId: 'empresa',
      versao: tabela === 'titulos' ? diario.dados.versao : 1,
    });
  estados.mudarStatus = async (_tx, { tabela }) => anotar(diario, `status ${tabela}`);
  estados.lerStatusEmLote = async (_tx, tabela, ids) => {
    const lido = { status: porTabela.get(tabela) ?? '', organizacaoId: 'empresa', versao: 1 };
    return Promise.resolve(new Map(ids.map((id) => [id, lido])));
  };
  estados.mudarStatusEmLote = async (_tx, tabela) => anotar(diario, `status ${tabela}`);
  const outbox = new OutboxPublisher();
  outbox.publicar = async () => Promise.resolve();
  outbox.publicarLote = async () => Promise.resolve();
  return new ExecutorDeTransicao(estados, auditor, outbox);
}

function solicitacoesDe(diario: Diario, excessos: readonly string[]): SolicitacoesRepository {
  const solicitacoes = new SolicitacoesRepository();
  solicitacoes.travarPendente = async () => Promise.resolve({ id: 's1', versao: 1 });
  solicitacoes.travarExcessosPendentes = async () =>
    Promise.resolve(excessos.map((id) => ({ id, versao: 1 })));
  solicitacoes.inserir = async () => {
    await anotar(diario, 'INSERT solicitação');
    return 2;
  };
  solicitacoes.conferirCoerencia = async () => anotar(diario, 'coerência');
  return solicitacoes;
}

export function montarBancada(cenario: Cenario): Bancada {
  const { antes, alcada, existentes = [], excessos = [], recusaDoBanco } = cenario;
  const logs: string[] = [];
  const diario: Diario = { dados: antes, passos: [], auditorias: [], alteracoes: [] };
  const consultas: ConsultaDaAlcada[] = [];
  const banco = new Banco('postgresql://inerte:1/nenhum');
  banco.comTenant = async (_ator, operacao) => operacao(txInerte());
  const fuso = new FusoDaEmpresaRepository();
  fuso.ler = async () => Promise.resolve('America/Sao_Paulo');
  const auditor = auditorDe(diario);
  const executor = executorDe(diario, auditor);
  const titulos = titulosDe(diario);
  if (recusaDoBanco !== undefined) titulos.atualizar = async () => Promise.reject(recusaDoBanco);
  const parcelas = parcelasDe(diario, existentes);
  const service = new EdicaoDeTituloService({
    banco,
    titulos,
    parcelas,
    rateios: rateiosDe(diario),
    regras: new ConjuntoDeRegras([]),
    duplicidade: new DuplicidadeDeTituloService(titulos, parcelas),
    alcada: new AlcadaDaEdicaoService({
      alcada: {
        regraPara: async (_tx, consulta) => {
          consultas.push(consulta);
          return Promise.resolve(alcada);
        },
      },
      solicitacoes: new SolicitacoesService({
        solicitacoes: solicitacoesDe(diario, excessos),
        executor,
        auditor,
        abertura: new RegistroDaAbertura({ auditor, outbox: { publicar: async () => Promise.resolve() } }),
      }),
      executor,
    }),
    executor,
    fuso,
    mapper: new TituloMapper(),
    auditor,
    logger: criarLogger('info', { write: (linha: string) => logs.push(linha) }),
    agora: () => T1,
  });
  const ator = Ator.doVinculo(
    { usuarioId: 'bia', organizacaoId: 'empresa', papel: 'admin_empresa' },
    ModulosAtivos.daAssinatura(['aprovacoes']),
  );
  return { service, ator, consultas, logs, ...diario };
}
