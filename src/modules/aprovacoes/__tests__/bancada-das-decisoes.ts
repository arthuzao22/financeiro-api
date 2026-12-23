import { CRITERIOS_DA_REGRA } from '../../../domain/aprovacoes/criterios-da-regra.js';
import { GUARDS_DA_DECISAO } from '../../../domain/aprovacoes/guards-da-decisao.js';
import { MotorDeAprovacao } from '../../../domain/aprovacoes/motor-de-aprovacao.js';
import type { DadosDoNivel } from '../../../domain/aprovacoes/nivel.js';
import { OrdemPorExigencia } from '../../../domain/aprovacoes/ordem-por-exigencia.js';
import { SelecaoDeRegra } from '../../../domain/aprovacoes/selecao-de-regra.js';
import type { StatusDaSolicitacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import type { DecisaoRegistrada } from '../../../domain/aprovacoes/solicitacao-em-decisao.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Auditor, type RegistroDeAuditoria } from '../../../infra/auditoria/auditor.js';
import { Banco } from '../../../infra/db/banco.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { EstadoRepository } from '../../../infra/transicoes/estado.repository.js';
import { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { CamposExtras } from '../../../infra/transicoes/tabelas-com-estado.js';
import { TABELAS_COM_ESTADO } from '../../../infra/transicoes/tabelas-com-estado.js';
import {
  VinculosDaEmpresaRepository,
  type VinculoDaEmpresa,
} from '../../equipe/repositories/vinculos-da-empresa.repository.js';
import { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import { SolicitacaoDeAprovacaoMapper } from '../mappers/solicitacao-de-aprovacao.mapper.js';
import { DecisoesRepository, type NovaDecisao } from '../repositories/decisoes.repository.js';
import { SolicitacoesRepository } from '../repositories/solicitacoes.repository.js';
import { TituloEmAprovacaoRepository } from '../repositories/titulo-em-aprovacao.repository.js';
import { DecisoesService } from '../services/decisoes.service.js';
import { ProcessoDaDecisao } from '../services/processo-da-decisao.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';

/**
 * O `DecisoesService` com motor, máquinas, executor e vínculos reais e só os repositórios falsos, em
 * memória. `passos` guarda a ordem das travas, das leituras e das escritas.
 */

export const AGORA = new Date('2026-12-22T15:00:00.000Z');
export const ABERTA_EM = new Date('2026-12-20T12:00:00.000Z');

export const nivelDe = (ordem: number, aprovacoesMinimas: number, usuarioIds: string[]): DadosDoNivel => ({
  ordem,
  aprovacoesMinimas,
  usuarioIds,
  papel: null,
});

/** Base: título de Caio, solicitação na versão 4, um nível com Ana. Quem decide é sempre Ana. */
export interface CenaDaDecisao {
  readonly niveis?: readonly DadosDoNivel[];
  readonly nivelAtual?: number;
  readonly status?: StatusDaSolicitacao;
  readonly decisoes?: readonly DecisaoRegistrada[];
  readonly criadorId?: string;
  readonly editores?: readonly string[];
  /** O vínculo de Ana relido na transação; `null` = sem vínculo. */
  readonly vinculo?: Partial<VinculoDaEmpresa> | null;
  readonly existe?: boolean;
}

interface Linha {
  status: string;
  versao: number;
  campos: CamposExtras;
}

interface Diario {
  readonly passos: string[];
  readonly auditorias: RegistroDeAuditoria[];
  readonly decisoes: DecisaoRegistrada[];
  readonly gravadas: NovaDecisao[];
  readonly titulo: Linha;
  readonly solicitacao: Linha;
}

export interface Bancada extends Diario {
  readonly service: DecisoesService;
  readonly ator: Ator;
}

function anotar(diario: Diario, passo: string): Promise<void> {
  diario.passos.push(passo);
  return Promise.resolve();
}

function solicitacoesDe(diario: Diario, cena: CenaDaDecisao): SolicitacoesRepository {
  const repositorio = new SolicitacoesRepository();
  const { niveis = [nivelDe(1, 1, ['ana'])], nivelAtual = 1, existe = true } = cena;
  repositorio.titulosDonos = async () => Promise.resolve(existe ? ['titulo'] : []);
  repositorio.travar = async () => anotar(diario, 'trava solicitação');
  repositorio.ler = async () => {
    if (!existe) return [];
    await anotar(diario, 'lê solicitação');
    const { status, versao, campos } = diario.solicitacao;
    const { nivel_atual } = campos;
    const solicitacao = {
      id: 'solicitacao',
      versao,
      tituloId: 'titulo',
      status: statusDe(status),
      motivo: 'criacao',
      abertaEm: ABERTA_EM,
      alcada: {
        regra: { id: 'regra', nome: 'Marketing' },
        niveis,
        nivelAtual: typeof nivel_atual === 'number' ? nivel_atual : nivelAtual,
      },
    } as const;
    return [solicitacao];
  };
  repositorio.conferirCoerencia = async () => anotar(diario, 'coerência');
  return repositorio;
}

const STATUS = ['pendente', 'aprovada', 'rejeitada', 'cancelada', 'substituida', 'dispensada'] as const;

function statusDe(texto: string): StatusDaSolicitacao {
  const status = STATUS.find((candidato) => candidato === texto);
  if (status === undefined) throw new Error(`status inesperado: ${texto}`);
  return status;
}

function titulosDe(diario: Diario, cena: CenaDaDecisao): TituloEmAprovacaoRepository {
  const titulos = new TituloEmAprovacaoRepository();
  titulos.travar = async () => anotar(diario, 'trava título');
  titulos.ler = async () => {
    await anotar(diario, 'lê título');
    const { criadorId = 'caio', editores = [] } = cena;
    return [{ id: 'titulo', versao: diario.titulo.versao, criadorId, editoresSensiveisIds: editores }];
  };
  titulos.resumir = async () =>
    Promise.resolve([
      {
        id: 'titulo',
        descricao: 'Campanha',
        status: diario.titulo.status === 'aberto' ? 'aberto' : 'aguardando_aprovacao',
        pessoa: { id: 'fornecedor', nome: 'Fornecedor' },
        valorTotal: Dinheiro.deTexto('9000.00'),
        primeiroVencimento: '2027-03-10',
      },
    ]);
  return titulos;
}

function decisoesDe(diario: Diario): DecisoesRepository {
  const decisoes = new DecisoesRepository();
  decisoes.listar = async () => {
    await anotar(diario, 'lê decisões');
    return diario.decisoes.map((decisao) => ({ ...decisao, solicitacaoId: 'solicitacao' }));
  };
  decisoes.inserir = async (_tx, nova) => {
    diario.gravadas.push(nova);
    diario.decisoes.push({ nivel: nova.nivel, usuarioId: nova.usuarioId, decisao: nova.decisao });
    return anotar(diario, 'INSERT decisão');
  };
  return decisoes;
}

function vinculosDe(diario: Diario, { vinculo = {} }: CenaDaDecisao): VinculosDaEmpresaService {
  const repositorio = new VinculosDaEmpresaRepository();
  repositorio.travar = async () => anotar(diario, 'trava vínculo');
  repositorio.obter = async () => {
    await anotar(diario, 'lê vínculo');
    if (vinculo === null) return null;
    const base = { nome: 'Ana', papel: 'aprovador', ativo: true, suspenso: false } as const;
    return { usuarioId: 'ana', ...base, permissoesExtra: [], permissoesNegadas: [], ...vinculo };
  };
  return new VinculosDaEmpresaService(repositorio);
}

function executorDe(diario: Diario): ExecutorDeTransicao {
  const estados = new EstadoRepository(TABELAS_COM_ESTADO);
  const linha = (tabela: string): Linha => (tabela === 'titulos' ? diario.titulo : diario.solicitacao);
  estados.lerStatus = async (_tx, { tabela }) => {
    const { status, versao } = linha(tabela);
    return Promise.resolve({ status, versao, organizacaoId: 'empresa' });
  };
  estados.mudarStatus = async (_tx, { tabela }, { para, versao, campos }) => {
    Object.assign(linha(tabela), { status: para, versao: versao + 1, campos });
    return anotar(diario, `${tabela} → ${para}`);
  };
  const auditor = new Auditor();
  auditor.registrar = async (_tx, registro) => {
    diario.auditorias.push(registro);
    return Promise.resolve();
  };
  const outbox = new OutboxPublisher();
  outbox.publicar = async () => Promise.resolve();
  return new ExecutorDeTransicao(estados, auditor, outbox);
}

export function montarMotorDeTeste(): MotorDeAprovacao {
  const selecao = new SelecaoDeRegra(CRITERIOS_DA_REGRA, new OrdemPorExigencia());
  return new MotorDeAprovacao(selecao, GUARDS_DA_DECISAO);
}

export function montarBancada(cena: CenaDaDecisao = {}): Bancada {
  const { status = 'pendente', decisoes = [] } = cena;
  const diario: Diario = {
    passos: [],
    auditorias: [],
    gravadas: [],
    decisoes: [...decisoes],
    titulo: { status: 'aguardando_aprovacao', versao: 7, campos: {} },
    solicitacao: { status, versao: 4, campos: {} },
  };
  const banco = new Banco('postgresql://inerte:1/nenhum');
  banco.comTenant = async (_ator, operacao) => operacao(txInerte());
  const motor = montarMotorDeTeste();
  const processo = new ProcessoDaDecisao({
    solicitacoes: solicitacoesDe(diario, cena),
    decisoes: decisoesDe(diario),
    titulos: titulosDe(diario, cena),
    motor,
    executor: executorDe(diario),
    mapper: new SolicitacaoDeAprovacaoMapper(motor),
    agora: () => AGORA,
  });
  const service = new DecisoesService({ banco, processo, vinculos: vinculosDe(diario, cena) });
  const ator = Ator.doVinculo(
    { usuarioId: 'ana', organizacaoId: 'empresa', papel: 'aprovador' },
    ModulosAtivos.daAssinatura(['aprovacoes']),
  );
  return { service, ator, ...diario };
}
