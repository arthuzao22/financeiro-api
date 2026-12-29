import {
  type AcaoDaImportacao,
  type ContextoDaImportacao,
  maquinaDaImportacao,
} from '../../../domain/extratos/importacao.maquina.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { CamposExtras } from '../../../infra/transicoes/tabelas-com-estado.js';
import { ErroConflito, ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type {
  ContaDoExtrato,
  ContasParaExtratoService,
} from '../../contas-financeiras/services/contas-para-extrato.service.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { ModulosDaEmpresaService } from '../../organizacoes/services/modulos-da-empresa.service.js';
import type { ImportacaoDto, ImportacaoMapper } from '../mappers/importacao.mapper.js';
import type {
  ChaveDaImportacao,
  DadosDaImportacao,
  ImportacoesRepository,
} from '../repositories/importacoes.repository.js';
import { traduzindoRecusasDaImportacao } from './recusas-da-importacao.js';

/** Folga para 10.000 linhas num banco ocupado; medido, confirmar leva menos de 2 s. */
const DURACAO_MAXIMA_MS = 60_000;

export interface DependenciasDasAcoes {
  readonly banco: Banco;
  readonly importacoes: ImportacoesRepository;
  readonly contas: ContasParaExtratoService;
  readonly modulos: Pick<ModulosDaEmpresaService, 'exigirContratado'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'exigirDoProprio'>;
  readonly executor: ExecutorDeTransicao;
  readonly mapper: ImportacaoMapper;
}

/** Ação sobre uma importação (`:id`), com a versão que a pessoa leu. */
export interface PedidoNaImportacao<E extends { readonly versao: number } = { readonly versao: number }> {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: E;
  readonly origem: OrigemRequisicao;
}

/** A importação e a conta dela, travadas nesta transação. */
export interface ImportacaoTravada {
  readonly chave: ChaveDaImportacao;
  readonly importacao: DadosDaImportacao;
  readonly conta: ContaDoExtrato;
}

export interface AcaoPedida {
  readonly acao: AcaoDaImportacao;
  readonly contexto: ContextoDaImportacao;
}

export interface MudancaPedida extends AcaoPedida {
  readonly campos?: CamposExtras;
  readonly justificativa?: string | undefined;
}

/** O que confirmar, descartar e desfazer têm em comum: travar, conferir e mudar o status com auditoria. */
export class AcoesDaPessoa {
  constructor(private readonly deps: DependenciasDasAcoes) {}

  /**
   * Uma transação com a conta travada antes da importação. 404 se não existe ou é de outra empresa. Depois das
   * duas, módulo e próprio vínculo são relidos: quem perdeu o acesso na espera recebe 403 (S7.F1).
   */
  async comTrava<T>(
    { ator, id }: PedidoNaImportacao,
    operacao: (tx: Tx, travada: ImportacaoTravada) => Promise<T>,
  ): Promise<T> {
    const noBanco = ator.noBanco();
    const chave = { id, organizacaoId: noBanco.organizacaoId };
    const naTransacao = async (tx: Tx): Promise<T> => {
      const travada = await this.travar(tx, chave);
      await this.relerAcesso(tx, ator);
      return operacao(tx, travada);
    };
    return traduzindoRecusasDaImportacao(async () =>
      this.deps.banco.comTenant(noBanco, naTransacao, { timeoutMs: DURACAO_MAXIMA_MS }),
    );
  }

  /** Versão, estado e guards, nesta ordem, sem gravar: para as regras que vêm depois deles. */
  conferir(
    { ator, entrada }: PedidoNaImportacao,
    { importacao }: ImportacaoTravada,
    pedida: AcaoPedida,
  ): void {
    const { versao, status: estado } = importacao;
    if (entrada.versao !== versao) throw new ErroConflito('estado_alterado', { versao });
    maquinaDaImportacao.destino({ ...pedida, estado, ator, origem: 'painel' });
  }

  /** Confere tudo de novo, muda o status e audita `importacao.<acao>`. */
  async mudar(tx: Tx, pedido: PedidoNaImportacao, mudanca: MudancaPedida): Promise<void> {
    const { justificativa, ...resto } = mudanca;
    await this.deps.executor.executar(tx, {
      ...resto,
      ...(justificativa !== undefined && { justificativa }),
      maquina: maquinaDaImportacao,
      alvo: { tabela: 'importacoes_extrato', id: pedido.id },
      versao: pedido.entrada.versao,
      ator: pedido.ator,
      origem: 'painel',
      requisicao: pedido.origem,
    });
  }

  /** A importação como ficou. */
  async dto(tx: Tx, { chave, conta }: ImportacaoTravada, ator: Ator): Promise<ImportacaoDto> {
    const importacao = this.existente(await this.deps.importacoes.obter(tx, chave));
    return this.deps.mapper.paraDto({ importacao, conta, conferencia: null }, ator);
  }

  private async relerAcesso(tx: Tx, ator: Ator): Promise<void> {
    await this.deps.modulos.exigirContratado(tx, ator.organizacaoId, 'bancario');
    await this.deps.vinculos.exigirDoProprio(tx, ator, ['extratos.importar']);
  }

  private async travar(tx: Tx, chave: ChaveDaImportacao): Promise<ImportacaoTravada> {
    const { contaId } = this.existente(await this.deps.importacoes.obterParaLer(tx, chave));
    const { organizacaoId } = chave;
    const conta = await this.deps.contas.travar(tx, { id: contaId, organizacaoId });
    const importacao = this.existente(await this.deps.importacoes.travar(tx, chave));
    return { chave, importacao, conta };
  }

  private existente<T>(lida: T | null): T {
    if (lida === null) throw new ErroNaoEncontrado('Importação');
    return lida;
  }
}
