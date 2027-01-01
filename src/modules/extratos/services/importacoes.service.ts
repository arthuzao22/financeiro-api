import type { Ator, AtorDoTenant } from '../../../domain/permissoes/ator.js';
import type { MimeAceito } from '../../../domain/arquivos/politica-de-arquivos.js';
import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { PublicadorDeEventos, RegistradorDeAuditoria } from '../../../infra/transicoes/portas.js';
import { ErroConflito, ErroRegra } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { ArquivosService } from '../../arquivos/services/arquivos.service.js';
import type {
  ContaDoExtrato,
  ContasParaExtratoService,
} from '../../contas-financeiras/services/contas-para-extrato.service.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import {
  AGREGADO_DA_IMPORTACAO,
  EVENTO_IMPORTACAO_CRIADA,
  type PayloadDaImportacaoCriada,
} from '../eventos/eventos-da-importacao.js';
import type { ImportacaoDto, ImportacaoMapper } from '../mappers/importacao.mapper.js';
import type {
  FormatoDoExtrato,
  ImportacoesRepository,
  NovaImportacao,
} from '../repositories/importacoes.repository.js';
import type { EntradaCriarImportacao } from '../validators/criar-importacao.validator.js';
import type { MapeamentoDaImportacaoService } from './mapeamento-da-importacao.service.js';
import { traduzindoRecusasDaImportacao } from './recusas-da-importacao.js';
import type { TransicoesDoSistema } from './transicoes-do-sistema.js';

/** Por empresa, no dia dela. Cada leitura ocupa a fila de todas e guarda até 10.000 linhas (S7.F4). */
export const MAXIMO_DE_IMPORTACOES_POR_DIA = 50;

/** `text/plain` vale para os dois: há banco que exporta qualquer um deles como `.txt`. */
const MIMES_DO_FORMATO: Readonly<Record<FormatoDoExtrato, readonly MimeAceito[]>> = {
  ofx: ['application/x-ofx', 'text/plain'],
  csv: ['text/csv', 'text/plain'],
};

export interface DependenciasDasImportacoes {
  readonly banco: Banco;
  readonly importacoes: ImportacoesRepository;
  readonly contas: ContasParaExtratoService;
  readonly mapeamentos: Pick<MapeamentoDaImportacaoService, 'copiar'>;
  readonly arquivos: Pick<ArquivosService, 'exigirParaVinculo'>;
  readonly transicoes: TransicoesDoSistema;
  readonly fuso: Pick<FusoDaEmpresaRepository, 'ler'>;
  readonly agora: () => Date;
  readonly outbox: PublicadorDeEventos<Tx>;
  readonly auditor: RegistradorDeAuditoria<Tx>;
  readonly mapper: ImportacaoMapper;
  readonly novoId: () => string;
}

export interface PedidoDeImportacao {
  readonly ator: Ator;
  readonly entrada: EntradaCriarImportacao;
  readonly origem: OrigemRequisicao;
}

/** A importação antes de copiar o mapeamento, que só se lê dentro da transação. */
interface ImportacaoPedida extends Omit<NovaImportacao, 'mapeamento'> {
  readonly mapeamentoId: string | undefined;
}

interface Conferida {
  readonly conta: ContaDoExtrato;
  readonly mapeamento: MapeamentoCsv | null;
}

/** As importações de extrato da empresa ativa (S7.3b; CSV, S7.5). */
export class ImportacoesService {
  constructor(private readonly deps: DependenciasDasImportacoes) {}

  /**
   * Abre a importação e pede a leitura ao worker, pelo outbox. Recusas, nesta ordem: as do arquivo
   * (`exigirParaVinculo`), as da conta (`travarParaImportar`), as do mapeamento (`copiar`), 409
   * `importacao_em_andamento` com `detalhes.importacaoId` e 422 `limite_diario_de_importacoes`. A aberta que
   * venceu expira aqui.
   */
  async criar(pedido: PedidoDeImportacao): Promise<ImportacaoDto> {
    const { ator, entrada } = pedido;
    const noBanco = ator.noBanco();
    const pedida = this.pedidaDe(noBanco, entrada);
    return traduzindoRecusasDaImportacao(async () =>
      this.deps.banco.comTenant(noBanco, async (tx) => {
        const { conta, mapeamento } = await this.conferir(tx, pedida);
        await this.deps.importacoes.criar(tx, { ...pedida, mapeamento });
        await this.anunciar(tx, pedida, pedido.origem);
        const gravada = await this.deps.importacoes.obter(tx, pedida);
        if (gravada === null) throw new Error('A importação recém-criada não foi encontrada.');
        return this.deps.mapper.paraDto({ importacao: gravada, conta, conferencia: null }, ator);
      }),
    );
  }

  private pedidaDe(noBanco: AtorDoTenant, entrada: EntradaCriarImportacao): ImportacaoPedida {
    const { organizacaoId, usuarioId: criadaPor } = noBanco;
    const { contaId, arquivoId, mapeamentoId } = entrada;
    const formato = mapeamentoId === undefined ? 'ofx' : 'csv';
    return { id: this.deps.novoId(), organizacaoId, contaId, arquivoId, formato, mapeamentoId, criadaPor };
  }

  private async conferir(tx: Tx, pedida: ImportacaoPedida): Promise<Conferida> {
    const { organizacaoId, contaId, arquivoId, mapeamentoId } = pedida;
    const { arquivos, contas, mapeamentos } = this.deps;
    const formato = { campo: 'arquivoId', mimes: MIMES_DO_FORMATO[pedida.formato] };
    await arquivos.exigirParaVinculo(tx, { id: arquivoId, organizacaoId, categoria: 'extrato', formato });
    const conta = await contas.travarParaImportar(tx, { id: contaId, organizacaoId });
    const mapeamento =
      mapeamentoId === undefined
        ? null
        : await mapeamentos.copiar(tx, { id: mapeamentoId, organizacaoId, contaId });
    await this.darLugar(tx, pedida);
    await this.exigirVagaNoDia(tx, organizacaoId);
    return { conta, mapeamento };
  }

  /** Uma aberta por conta: a vencida expira, a outra recusa. */
  private async darLugar(tx: Tx, { organizacaoId, contaId }: ImportacaoPedida): Promise<void> {
    const aberta = await this.deps.importacoes.abertaDaConta(tx, organizacaoId, contaId);
    if (aberta === null) return;
    if (!aberta.vencida) throw new ErroConflito('importacao_em_andamento', { importacaoId: aberta.id });
    await this.deps.transicoes.expirar(tx, { id: aberta.id, organizacaoId });
  }

  private async exigirVagaNoDia(tx: Tx, organizacaoId: string): Promise<void> {
    const { importacoes, fuso, agora } = this.deps;
    await importacoes.travarCriacao(tx, organizacaoId);
    const daEmpresa = await fuso.ler(tx, organizacaoId);
    const hoje = DataDeNegocio.hoje(agora(), daEmpresa).toString();
    const pedidos = await importacoes.pedidosRecentes(tx, organizacaoId);
    const deHoje = pedidos.filter((em) => DataDeNegocio.hoje(em, daEmpresa).toString() === hoje);
    if (deHoje.length < MAXIMO_DE_IMPORTACOES_POR_DIA) return;
    throw new ErroRegra('limite_diario_de_importacoes', { limite: MAXIMO_DE_IMPORTACOES_POR_DIA });
  }

  /** O evento que leva a leitura ao worker e a auditoria. */
  private async anunciar(tx: Tx, pedida: ImportacaoPedida, origem: OrigemRequisicao): Promise<void> {
    const { id, organizacaoId, contaId, arquivoId, formato, mapeamentoId, criadaPor: usuarioId } = pedida;
    const payload: PayloadDaImportacaoCriada = { usuarioId };
    await this.deps.outbox.publicar(tx, {
      organizacaoId,
      tipo: EVENTO_IMPORTACAO_CRIADA,
      agregadoTipo: AGREGADO_DA_IMPORTACAO,
      agregadoId: id,
      payload,
    });
    const doCsv = mapeamentoId === undefined ? {} : { mapeamentoId };
    await this.deps.auditor.registrar(tx, {
      organizacaoId,
      usuarioId,
      acao: 'importacao.criar',
      entidadeTipo: AGREGADO_DA_IMPORTACAO,
      entidadeId: id,
      depois: { status: 'processando', contaId, arquivoId, formato, ...doCsv },
      origem,
    });
  }
}
