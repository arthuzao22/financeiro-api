import { Baixa } from '../../../domain/baixas/baixa.js';
import { encargosAClassificar } from '../../../domain/baixas/funcoes-dos-encargos.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroConflito } from '../../../shared/errors/index.js';
import type { ContasParaLancamentoService } from '../../contas-financeiras/services/contas-para-lancamento.service.js';
import type { ClassificacaoDoEncargo } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { CategoriasPorFuncaoService } from '../../plano-de-contas/services/categorias-por-funcao.service.js';
import type {
  ParcelaParaBaixa,
  TituloParaBaixa,
  TituloSobBaixaService,
} from '../../titulos/services/titulo-sob-baixa.service.js';
import type { PagamentoPretendido, PedidoDeBaixa } from './pedido-de-baixa.js';
import { exigirTituloQueAceitaBaixa, parcelaDevida } from './titulo-que-aceita-baixa.js';

export interface DependenciasDaConferencia {
  readonly titulos: Pick<TituloSobBaixaService, 'travarParcelas'>;
  readonly categorias: Pick<CategoriasPorFuncaoService, 'travar'>;
  readonly contas: Pick<ContasParaLancamentoService, 'travar'>;
}

/** O pedido com o título dele já travado. */
export interface BaixaAConferir<P extends PagamentoPretendido = PedidoDeBaixa> {
  readonly pedido: P;
  readonly titulo: TituloParaBaixa;
  readonly hoje: DataDeNegocio;
}

/** Tudo conferido e travado (título → parcelas → categorias → conta), pronto para gravar. */
export interface BaixaConferida<P extends PagamentoPretendido = PedidoDeBaixa> extends BaixaAConferir<P> {
  readonly parcelas: readonly ParcelaParaBaixa[];
  readonly parcela: ParcelaParaBaixa;
  readonly baixa: Baixa;
  readonly classificacoes: readonly ClassificacaoDoEncargo[];
}

/** A primeira recusa; quem tem uma própria logo depois dela, como o pedido de excesso, a chama antes. */
export function exigirVersaoLida({ pedido, titulo }: BaixaAConferir<PagamentoPretendido>): void {
  const { versao } = titulo;
  if (versao !== pedido.entrada.versao) throw new ErroConflito('estado_alterado', { versao });
}

/**
 * As conferências da baixa que não dependem do limite aprovado (S6.4b), as mesmas para baixar e para pedir o
 * excesso (S6.4e3). O limite fica com quem chama: vem depois das recusas da conta, para ninguém pedir aprovação
 * de um pagamento que seria recusado por outro motivo.
 */
export class ConferenciaDaBaixa {
  constructor(private readonly deps: DependenciasDaConferencia) {}

  /**
   * Recusas, nesta ordem: versão → aprovação e estado → parcela → `Baixa.registrar` → conta. As travas seguem a
   * ordem global. O tipo do título não importa: pagar e receber passam pelas mesmas (S6.5).
   */
  async conferir<P extends PagamentoPretendido>(
    tx: Tx,
    aConferir: BaixaAConferir<P>,
  ): Promise<BaixaConferida<P>> {
    exigirVersaoLida(aConferir);
    const { pedido, titulo, hoje } = aConferir;
    exigirTituloQueAceitaBaixa(titulo, pedido.ator);
    const { parcelaId, contaId, dataEfetiva: data, valorPago, multa, juros, desconto } = pedido.entrada;
    const { organizacaoId } = pedido.ator;
    const travadas = await this.deps.titulos.travarParcelas(tx, { organizacaoId, ids: [titulo.id] });
    const parcelas = travadas.get(titulo.id) ?? [];
    const parcela = parcelaDevida(parcelas, parcelaId);
    const baixa = Baixa.registrar(parcela, { valorPago, encargos: { multa, juros, desconto }, data }, hoje);
    const conferida = { ...aConferir, parcelas, parcela, baixa };
    const classificacoes = await this.classificar(tx, conferida);
    await this.deps.contas.travar(tx, { organizacaoId, contaId, data });
    return { ...conferida, classificacoes };
  }

  /** Cada encargo maior que zero na categoria da função dele (D72 d), travada. */
  private async classificar(
    tx: Tx,
    { pedido, titulo, baixa }: Omit<BaixaConferida<PagamentoPretendido>, 'classificacoes'>,
  ): Promise<ClassificacaoDoEncargo[]> {
    const { organizacaoId } = pedido.ator;
    const encargos = encargosAClassificar(titulo.tipo, baixa.alocacao);
    const funcoes = encargos.map(({ funcao }) => funcao);
    const categorias = await this.deps.categorias.travar(tx, { organizacaoId, funcoes });
    return encargos.map(({ componente, funcao, valor }) => {
      const categoriaId = categorias.get(funcao);
      if (categoriaId === undefined) throw new Error(`Categoria de ${funcao} não veio travada.`);
      return { componente, categoriaId, valor };
    });
  }
}
