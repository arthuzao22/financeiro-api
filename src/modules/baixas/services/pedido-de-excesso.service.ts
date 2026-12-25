import type { ExcessoPedido } from '../../../domain/aprovacoes/excesso-pedido.js';
import { encargosDas } from '../../../domain/baixas/baixa-da-parcela.js';
import { ToleranciaDeBaixa } from '../../../domain/baixas/tolerancia-de-baixa.js';
import { valorDasParcelas } from '../../../domain/titulos/valor-das-parcelas.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type {
  AberturaDeExcessoService,
  EncargosPagos,
  PedidoPreparado,
} from '../../aprovacoes/services/abertura-de-excesso.service.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { LivroDaBaixaService } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { TituloSobBaixaService } from '../../titulos/services/titulo-sob-baixa.service.js';
import type { PedidoDeExcessoDto, PedidoDeExcessoMapper } from '../mappers/pedido-de-excesso.mapper.js';
import {
  type BaixaAConferir,
  type BaixaConferida,
  type ConferenciaDaBaixa,
  exigirVersaoLida,
} from './conferencia-da-baixa.js';
import type { LimiteDaBaixaService, LimitePreparado } from './limite-da-baixa.service.js';
import type { PagamentoPretendido } from './pedido-de-baixa.js';
import type { LeitorDoFuso } from './registro-de-baixa.service.js';

export interface DependenciasDoPedidoDeExcesso {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly titulos: Pick<TituloSobBaixaService, 'travar' | 'rateioDo'>;
  readonly livro: Pick<LivroDaBaixaService, 'baixasPorParcela'>;
  readonly conferencia: Pick<ConferenciaDaBaixa, 'conferir'>;
  readonly limite: Pick<LimiteDaBaixaService, 'preparar'>;
  readonly aberturas: Pick<AberturaDeExcessoService, 'preparar' | 'abrirOuDevolver'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'exigirDoProprio'>;
  readonly fuso: LeitorDoFuso;
  readonly mapper: PedidoDeExcessoMapper;
  readonly agora: () => Date;
}

type PagamentoConferido = BaixaConferida<PagamentoPretendido>;

/** As da rota, relidas com o vínculo travado: quem perdeu uma enquanto esperava não pede. */
const PERMISSOES = ['baixas.registrar', 'titulos.ver'] as const;

/** Só ao pagar há limite de multa e juros a pedir (S6.5). Depois da versão e antes do estado do título. */
function exigirTituloAPagar(aConferir: BaixaAConferir<PagamentoPretendido>): void {
  exigirVersaoLida(aConferir);
  if (aConferir.titulo.tipo !== 'pagar') throw new ErroRegra('titulo_nao_e_a_pagar');
}

/** Os valores do pedido (D74 b), pela mesma conta que recusa a baixa; `null` = a baixa passaria. */
function valoresDoPedido(
  { parcela, baixa }: PagamentoConferido,
  { limite, anteriores }: LimitePreparado,
): ExcessoPedido | null {
  const atual = { ...baixa.alocacao, data: baixa.data };
  const acima = limite.conferir(anteriores, atual);
  if (acima === null) return null;
  const { previsto } = ToleranciaDeBaixa.da(parcela).conferir(anteriores, atual);
  return { previsto, limite: acima.limite, teto: acima.informado };
}

/**
 * Pedir a aprovação da multa e dos juros que a baixa recusou (`POST /titulos/:id/baixas/excesso`, S6.4e3; D71
 * a D77). Uma transação `comTenant`: título travado (404) → versão e tipo → as conferências da baixa → o
 * limite dela → se passou, regra e pedido pendente travados → o próprio vínculo, a última trava (403) →
 * `excesso_desnecessario` → abre ou devolve o pedido. O título e a versão dele não mudam: a pessoa refaz a
 * baixa depois da aprovação.
 */
export class PedidoDeExcessoService {
  constructor(private readonly deps: DependenciasDoPedidoDeExcesso) {}

  async pedir(pedido: PagamentoPretendido): Promise<PedidoDeExcessoDto> {
    const { ator, origem: requisicao } = pedido;
    const { banco, vinculos, aberturas, mapper } = this.deps;
    return banco.comTenant(ator.noBanco(), async (tx) => {
      const conferida = await this.conferir(tx, pedido);
      const preparado = await this.preparar(tx, conferida);
      await vinculos.exigirDoProprio(tx, ator, PERMISSOES);
      if (preparado === null) throw new ErroRegra('excesso_desnecessario');
      return mapper.paraDto(await aberturas.abrirOuDevolver(tx, preparado, { ator, requisicao }));
    });
  }

  private async conferir(tx: Tx, pedido: PagamentoPretendido): Promise<PagamentoConferido> {
    const { organizacaoId } = pedido.ator;
    const { fuso, agora, titulos, conferencia } = this.deps;
    const hoje = DataDeNegocio.hoje(agora(), await fuso.ler(tx, organizacaoId));
    const titulo = await titulos.travar(tx, { organizacaoId, id: pedido.tituloId });
    const aConferir = { pedido, titulo, hoje };
    exigirTituloAPagar(aConferir);
    return conferencia.conferir(tx, aConferir);
  }

  /** `null` = a baixa passaria: nem regra nem pedido pendente são procurados. */
  private async preparar(tx: Tx, conferida: PagamentoConferido): Promise<PedidoPreparado | null> {
    const valores = valoresDoPedido(conferida, await this.deps.limite.preparar(tx, conferida));
    if (valores === null) return null;
    const { pedido, titulo, parcelas, parcela } = conferida;
    const { organizacaoId } = pedido.ator;
    const valorTotal = valorDasParcelas(parcelas);
    const rateio = await this.deps.titulos.rateioDo(tx, { organizacaoId, id: titulo.id });
    return this.deps.aberturas.preparar(tx, {
      organizacaoId,
      tituloId: titulo.id,
      parcelaId: parcela.id,
      titulo: { tipo: titulo.tipo, valorTotal, rateio },
      aprovado: titulo.aprovadoEm !== null,
      valores,
      outras: await this.pagosNasOutras(tx, conferida),
    });
  }

  private async pagosNasOutras(
    tx: Tx,
    { pedido, parcelas, parcela }: PagamentoConferido,
  ): Promise<EncargosPagos[]> {
    const { organizacaoId } = pedido.ator;
    const parcelaIds = parcelas.map(({ id }) => id).filter((id) => id !== parcela.id);
    const porParcela = await this.deps.livro.baixasPorParcela(tx, { organizacaoId, parcelaIds });
    return parcelaIds.map((parcelaId) => ({
      parcelaId,
      pagos: encargosDas(porParcela.get(parcelaId) ?? []),
    }));
  }
}
