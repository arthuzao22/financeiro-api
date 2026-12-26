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
import type {
  TituloParaBaixa,
  TituloSobBaixaService,
} from '../../titulos/services/titulo-sob-baixa.service.js';
import type { PedidoDeExcessoDto, PedidoDeExcessoMapper } from '../mappers/pedido-de-excesso.mapper.js';
import type { ConferenciaDaBaixa } from './conferencia-da-baixa.js';
import { type BaixaConferida, exigirVersaoLida, type TituloConferido } from './itens-da-baixa.js';
import type { LeitorDoFuso } from './leitor-do-fuso.js';
import {
  type LimiteDaBaixaService,
  limiteDaParcela,
  type LimitePreparado,
} from './limite-da-baixa.service.js';
import type { PagamentoPretendido } from './pedido-de-baixa.js';
import { comoPagamentoDeTitulos } from './pedido-de-baixas.js';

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

/** O título e a única parcela do pedido, como a conferência da baixa os devolve. */
interface PagamentoConferido extends TituloConferido, BaixaConferida {
  readonly organizacaoId: string;
}

/** As da rota, relidas com o vínculo travado: quem perdeu uma enquanto esperava não pede. */
const PERMISSOES = ['baixas.registrar', 'titulos.ver'] as const;

/** Só ao pagar há limite de multa e juros a pedir (S6.5). Depois da versão e antes do estado do título. */
function exigirTituloAPagar({ entrada }: PagamentoPretendido, titulo: TituloParaBaixa): void {
  exigirVersaoLida(entrada.versao, titulo);
  if (titulo.tipo !== 'pagar') throw new ErroRegra('titulo_nao_e_a_pagar');
}

function unicaParcela([titulo]: readonly TituloConferido[], organizacaoId: string): PagamentoConferido {
  const [baixa] = titulo?.baixas ?? [];
  if (titulo === undefined || baixa === undefined) throw new Error('Pedido de excesso sem a parcela.');
  return { organizacaoId, ...titulo, ...baixa };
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
    exigirTituloAPagar(pedido, titulo);
    const travados = new Map([[titulo.id, titulo]]);
    const aConferir = { pedido: comoPagamentoDeTitulos(pedido), travados, hoje };
    return unicaParcela((await conferencia.conferir(tx, aConferir)).titulos, organizacaoId);
  }

  /** `null` = a baixa passaria: nem regra nem pedido pendente são procurados. */
  private async preparar(tx: Tx, conferida: PagamentoConferido): Promise<PedidoPreparado | null> {
    const { organizacaoId, titulo, parcelas, parcela } = conferida;
    const limites = await this.deps.limite.preparar(tx, { organizacaoId, titulos: [conferida] });
    const valores = valoresDoPedido(conferida, limiteDaParcela(limites, parcela.id));
    if (valores === null) return null;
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
    { organizacaoId, parcelas, parcela }: PagamentoConferido,
  ): Promise<EncargosPagos[]> {
    const parcelaIds = parcelas.map(({ id }) => id).filter((id) => id !== parcela.id);
    const porParcela = await this.deps.livro.baixasPorParcela(tx, { organizacaoId, parcelaIds });
    return parcelaIds.map((parcelaId) => ({
      parcelaId,
      pagos: encargosDas(porParcela.get(parcelaId) ?? []),
    }));
  }
}
