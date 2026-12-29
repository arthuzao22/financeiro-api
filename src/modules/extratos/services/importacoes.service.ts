import type { Ator, AtorDoTenant } from '../../../domain/permissoes/ator.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { PublicadorDeEventos, RegistradorDeAuditoria } from '../../../infra/transicoes/portas.js';
import { ErroConflito } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { ArquivosService } from '../../arquivos/services/arquivos.service.js';
import type {
  ContaDoExtrato,
  ContasParaExtratoService,
} from '../../contas-financeiras/services/contas-para-extrato.service.js';
import {
  AGREGADO_DA_IMPORTACAO,
  EVENTO_IMPORTACAO_CRIADA,
  type PayloadDaImportacaoCriada,
} from '../eventos/eventos-da-importacao.js';
import type { ImportacaoDto, ImportacaoMapper } from '../mappers/importacao.mapper.js';
import type { ImportacoesRepository, NovaImportacao } from '../repositories/importacoes.repository.js';
import type { EntradaCriarImportacao } from '../validators/criar-importacao.validator.js';
import { traduzindoRecusasDaImportacao } from './recusas-da-importacao.js';
import type { TransicoesDoSistema } from './transicoes-do-sistema.js';

export interface DependenciasDasImportacoes {
  readonly banco: Banco;
  readonly importacoes: ImportacoesRepository;
  readonly contas: ContasParaExtratoService;
  readonly arquivos: Pick<ArquivosService, 'exigirParaVinculo'>;
  readonly transicoes: TransicoesDoSistema;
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

/** As importações de extrato da empresa ativa (S7.3b). */
export class ImportacoesService {
  constructor(private readonly deps: DependenciasDasImportacoes) {}

  /**
   * Abre a importação e pede a leitura ao worker, pelo outbox. Recusas, nesta ordem: as do arquivo
   * (`exigirParaVinculo`), as da conta (`travarParaImportar`) e 409 `importacao_em_andamento` com
   * `detalhes.importacaoId`. A aberta que venceu expira aqui.
   */
  async criar(pedido: PedidoDeImportacao): Promise<ImportacaoDto> {
    const { ator, entrada } = pedido;
    const noBanco = ator.noBanco();
    const nova = this.novaDe(noBanco, entrada);
    return traduzindoRecusasDaImportacao(async () =>
      this.deps.banco.comTenant(noBanco, async (tx) => {
        const conta = await this.conferir(tx, nova);
        await this.gravar(tx, nova, pedido.origem);
        const gravada = await this.deps.importacoes.obter(tx, nova);
        if (gravada === null) throw new Error('A importação recém-criada não foi encontrada.');
        return this.deps.mapper.paraDto({ importacao: gravada, conta, conferencia: null }, ator);
      }),
    );
  }

  private novaDe(noBanco: AtorDoTenant, { contaId, arquivoId }: EntradaCriarImportacao): NovaImportacao {
    const { organizacaoId, usuarioId: criadaPor } = noBanco;
    return { id: this.deps.novoId(), organizacaoId, contaId, arquivoId, formato: 'ofx', criadaPor };
  }

  private async conferir(
    tx: Tx,
    { organizacaoId, contaId, arquivoId }: NovaImportacao,
  ): Promise<ContaDoExtrato> {
    const { arquivos, contas, importacoes, transicoes } = this.deps;
    await arquivos.exigirParaVinculo(tx, { id: arquivoId, organizacaoId, categoria: 'extrato' });
    const conta = await contas.travarParaImportar(tx, { id: contaId, organizacaoId });
    const aberta = await importacoes.abertaDaConta(tx, organizacaoId, contaId);
    if (aberta === null) return conta;
    if (!aberta.vencida) throw new ErroConflito('importacao_em_andamento', { importacaoId: aberta.id });
    await transicoes.expirar(tx, { id: aberta.id, organizacaoId });
    return conta;
  }

  private async gravar(tx: Tx, nova: NovaImportacao, origem: OrigemRequisicao): Promise<void> {
    const { id, organizacaoId, contaId, arquivoId, formato, criadaPor: usuarioId } = nova;
    const payload: PayloadDaImportacaoCriada = { usuarioId };
    await this.deps.importacoes.criar(tx, nova);
    await this.deps.outbox.publicar(tx, {
      organizacaoId,
      tipo: EVENTO_IMPORTACAO_CRIADA,
      agregadoTipo: AGREGADO_DA_IMPORTACAO,
      agregadoId: id,
      payload,
    });
    await this.deps.auditor.registrar(tx, {
      organizacaoId,
      usuarioId,
      acao: 'importacao.criar',
      entidadeTipo: AGREGADO_DA_IMPORTACAO,
      entidadeId: id,
      depois: { status: 'processando', contaId, arquivoId, formato },
      origem,
    });
  }
}
