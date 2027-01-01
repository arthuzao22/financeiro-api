import { colunaEmConflito } from '../../../domain/extratos/csv/coerencia-do-mapeamento.js';
import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { RegistradorDeAuditoria } from '../../../infra/transicoes/portas.js';
import { ErroConflito, ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { ContasParaExtratoService } from '../../contas-financeiras/services/contas-para-extrato.service.js';
import type { MapeamentoCsvDto, MapeamentoCsvMapper } from '../mappers/mapeamento-csv.mapper.js';
import type {
  DadosDoMapeamentoCsv,
  MapeamentosCsvRepository,
} from '../repositories/mapeamentos-csv.repository.js';
import type { EntradaAlterarMapeamentoCsv } from '../validators/alterar-mapeamento-csv.validator.js';
import type { EntradaCriarMapeamentoCsv } from '../validators/criar-mapeamento-csv.validator.js';
import type { EntradaListarMapeamentosCsv } from '../validators/listar-mapeamentos-csv.validator.js';
import { traduzindoConflitosDoMapeamento } from './conflitos-do-mapeamento-csv.js';
import {
  camposMudadosDoMapeamento,
  retratoDoMapeamento,
  retratoDosCamposDoMapeamento,
  type RetratoDoMapeamentoCsv,
} from './retratos-do-mapeamento-csv.js';

export interface DependenciasDosMapeamentosCsv {
  readonly banco: Banco;
  readonly mapeamentos: MapeamentosCsvRepository;
  readonly contas: Pick<ContasParaExtratoService, 'travarParaImportar'>;
  readonly mapper: MapeamentoCsvMapper;
  readonly auditor: RegistradorDeAuditoria<Tx>;
  readonly novoId: () => string;
}

/** Quem pede, o que pede e de onde (para a auditoria). */
export interface PedidoDeMapeamentoCsv<E> {
  readonly ator: Ator;
  readonly entrada: E;
  readonly origem: OrigemRequisicao;
}

export interface PedidoNoMapeamentoCsv<E> extends PedidoDeMapeamentoCsv<E> {
  readonly id: string;
}

/** Por empresa, ativos e inativos: a lista vem inteira, sem paginação (S7.F4). */
export const MAXIMO_DE_MAPEAMENTOS_CSV = 200;

const ENTIDADE = 'mapeamento_csv';

interface Registro {
  readonly acao: 'criar' | 'alterar';
  readonly id: string;
  readonly antes?: RetratoDoMapeamentoCsv;
  readonly depois: RetratoDoMapeamentoCsv;
}

function exigirCoerencia(config: MapeamentoCsv): void {
  const coluna = colunaEmConflito(config);
  if (coluna !== null) throw new ErroRegra('mapeamento_csv_coluna_em_conflito', { coluna });
}

/** Desativar um modelo antigo não depende das regras de hoje. */
function exigirCoerenciaAoAlterar(
  entrada: EntradaAlterarMapeamentoCsv,
  { ativo, config }: { readonly ativo: boolean; readonly config: MapeamentoCsv },
): void {
  if (ativo || entrada.config !== undefined) exigirCoerencia(config);
}

function existente(gravado: DadosDoMapeamentoCsv | null): DadosDoMapeamentoCsv {
  if (gravado === null) throw new ErroNaoEncontrado('Mapeamento de CSV');
  return gravado;
}

/**
 * Os modelos de CSV da empresa ativa (S7.5). Mudar ou desativar um modelo não alcança as importações: cada uma
 * guarda a cópia da config com que nasceu.
 */
export class MapeamentosCsvService {
  constructor(private readonly deps: DependenciasDosMapeamentosCsv) {}

  async listar(ator: Ator, entrada: EntradaListarMapeamentosCsv): Promise<MapeamentoCsvDto[]> {
    const noBanco = ator.noBanco();
    const filtro = { ...entrada, organizacaoId: noBanco.organizacaoId };
    const modelos = await this.deps.banco.comTenant(noBanco, async (tx) =>
      this.deps.mapeamentos.listar(tx, filtro),
    );
    return modelos.map((modelo) => this.deps.mapper.paraDto(modelo));
  }

  /** 404 se não existe ou é de outra empresa. */
  async obter(ator: Ator, id: string): Promise<MapeamentoCsvDto> {
    const noBanco = ator.noBanco();
    const { organizacaoId } = noBanco;
    const modelo = await this.deps.banco.comTenant(noBanco, async (tx) =>
      this.deps.mapeamentos.obter(tx, { id, organizacaoId }),
    );
    return this.deps.mapper.paraDto(existente(modelo));
  }

  /**
   * Nasce ativo. Recusas, nesta ordem: coluna em conflito, as da conta (se houver), o máximo da empresa e o nome
   * repetido (409).
   */
  async criar(pedido: PedidoDeMapeamentoCsv<EntradaCriarMapeamentoCsv>): Promise<MapeamentoCsvDto> {
    const { ator, entrada } = pedido;
    const noBanco = ator.noBanco();
    const { organizacaoId } = noBanco;
    exigirCoerencia(entrada.config);
    return traduzindoConflitosDoMapeamento(async () =>
      this.deps.banco.comTenant(noBanco, async (tx) => {
        const { contaId } = entrada;
        if (contaId !== null) await this.deps.contas.travarParaImportar(tx, { id: contaId, organizacaoId });
        await this.exigirVaga(tx, organizacaoId);
        const novo = { ...entrada, id: this.deps.novoId(), organizacaoId };
        const criado = await this.deps.mapeamentos.criar(tx, novo);
        await this.auditar(tx, pedido, { acao: 'criar', id: criado.id, depois: retratoDoMapeamento(criado) });
        return this.deps.mapper.paraDto(criado);
      }),
    );
  }

  private async exigirVaga(tx: Tx, organizacaoId: string): Promise<void> {
    await this.deps.mapeamentos.travarCriacao(tx, organizacaoId);
    const total = await this.deps.mapeamentos.contar(tx, organizacaoId);
    if (total < MAXIMO_DE_MAPEAMENTOS_CSV) return;
    throw new ErroRegra('mapeamentos_csv_demais', { limite: MAXIMO_DE_MAPEAMENTOS_CSV });
  }

  /** Recusas, nesta ordem: 404, versão (409), coluna em conflito e nome repetido (409). */
  async alterar(pedido: PedidoNoMapeamentoCsv<EntradaAlterarMapeamentoCsv>): Promise<MapeamentoCsvDto> {
    return traduzindoConflitosDoMapeamento(async () =>
      this.deps.banco.comTenant(pedido.ator.noBanco(), async (tx) =>
        this.deps.mapper.paraDto(await this.alterarNa(tx, pedido)),
      ),
    );
  }

  /** Sem mudança real, devolve o atual sem gravar. */
  private async alterarNa(
    tx: Tx,
    pedido: PedidoNoMapeamentoCsv<EntradaAlterarMapeamentoCsv>,
  ): Promise<DadosDoMapeamentoCsv> {
    const { ator, id, entrada } = pedido;
    const { organizacaoId } = ator.noBanco();
    const atual = existente(await this.deps.mapeamentos.travar(tx, { id, organizacaoId }));
    const { versao } = atual;
    if (entrada.versao !== versao) throw new ErroConflito('estado_alterado', { versao });
    const { nome = atual.nome, config = atual.config, ativo = atual.ativo } = entrada;
    const campos = { nome, config, ativo };
    exigirCoerenciaAoAlterar(entrada, campos);
    const mudados = camposMudadosDoMapeamento(atual, campos);
    if (mudados.length === 0) return atual;
    const gravado = await this.deps.mapeamentos.atualizar(tx, { id, organizacaoId, versao, campos });
    if (gravado === null) throw new ErroConflito('estado_alterado');
    const antes = retratoDosCamposDoMapeamento(atual, mudados);
    const depois = retratoDosCamposDoMapeamento(gravado, mudados);
    await this.auditar(tx, pedido, { acao: 'alterar', id, antes, depois });
    return gravado;
  }

  private async auditar(
    tx: Tx,
    { ator, origem }: PedidoDeMapeamentoCsv<unknown>,
    { acao, id, ...retratos }: Registro,
  ): Promise<void> {
    const { organizacaoId, usuarioId } = ator.noBanco();
    await this.deps.auditor.registrar(tx, {
      organizacaoId,
      usuarioId,
      acao: `${ENTIDADE}.${acao}`,
      entidadeTipo: ENTIDADE,
      entidadeId: id,
      ...retratos,
      origem,
    });
  }
}
