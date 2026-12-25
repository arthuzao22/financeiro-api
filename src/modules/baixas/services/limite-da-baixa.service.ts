import type { FaixasDoTitulo } from '../../../domain/aprovacoes/faixas-de-aprovacao.js';
import { encargosDas, type BaixaDaParcela } from '../../../domain/baixas/baixa-da-parcela.js';
import { separarPorTeto } from '../../../domain/baixas/encargos-das-outras.js';
import { LimiteComTeto } from '../../../domain/baixas/limite-com-teto.js';
import { SEM_LIMITE, type LimiteDeEncargos } from '../../../domain/baixas/limite-de-encargos.js';
import { LimiteDoAprovado } from '../../../domain/baixas/limite-do-aprovado.js';
import { LimiteSemAprovacao } from '../../../domain/baixas/limite-sem-aprovacao.js';
import { ToleranciaDeBaixa } from '../../../domain/baixas/tolerancia-de-baixa.js';
import { valorDasParcelas } from '../../../domain/titulos/valor-das-parcelas.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { AlcadaService } from '../../aprovacoes/services/alcada.service.js';
import type {
  PedidosDeExcessoService,
  TetosPorParcela,
} from '../../aprovacoes/services/pedidos-de-excesso.service.js';
import type { LivroDaBaixaService } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { TituloSobBaixaService } from '../../titulos/services/titulo-sob-baixa.service.js';
import type { BaixaConferida } from './conferencia-da-baixa.js';
import type { PagamentoPretendido } from './pedido-de-baixa.js';

export interface DependenciasDoLimiteDaBaixa {
  readonly alcada: Pick<AlcadaService, 'faixasPara'>;
  readonly titulos: Pick<TituloSobBaixaService, 'rateioDo'>;
  readonly livro: Pick<LivroDaBaixaService, 'baixasPorParcela'>;
  readonly excessos: Pick<PedidosDeExcessoService, 'tetosVigentes'>;
}

/** O limite da parcela e as baixas não estornadas dela, para `limite.conferir(anteriores, atual)`. */
export interface LimitePreparado {
  readonly limite: LimiteDeEncargos;
  readonly anteriores: readonly BaixaDaParcela[];
}

type PagamentoConferido = BaixaConferida<PagamentoPretendido>;

const NAO_CONFERE: LimitePreparado = { limite: SEM_LIMITE, anteriores: [] };

const tetoDa = (parcelaId: string, tetos: TetosPorParcela): Dinheiro =>
  tetos.get(parcelaId) ?? Dinheiro.zero();

/**
 * Qual limite de multa e juros vale para a baixa (D69, D75), com o título, as parcelas e a conta já travados.
 * Só trava e lê: a recusa fica com quem chama, depois da trava do vínculo.
 */
export class LimiteDaBaixaService {
  constructor(private readonly deps: DependenciasDoLimiteDaBaixa) {}

  /**
   * Título a receber: sem limite, nada lido (D80 d). A pagar e aprovado: a tolerância da D69. Não aprovado e
   * com multa ou juros: o limite da D75, com o módulo e as regras travados. Nos dois, o teto aprovado da
   * parcela, se for maior (D72 a). Não aprovado e sem encargo: nada a conferir, nem regra ou teto lido (D75 c).
   */
  async preparar(tx: Tx, conferida: PagamentoConferido): Promise<LimitePreparado> {
    if (conferida.titulo.tipo === 'receber') return NAO_CONFERE;
    if (conferida.titulo.aprovadoEm !== null) return this.doAprovado(tx, conferida);
    const { multa, juros } = conferida.baixa.alocacao;
    return multa.somar(juros).ehZero() ? NAO_CONFERE : this.semAprovacao(tx, conferida);
  }

  private async doAprovado(
    tx: Tx,
    { pedido, titulo, parcela }: PagamentoConferido,
  ): Promise<LimitePreparado> {
    const { organizacaoId } = pedido.ator;
    const parcelaIds = [parcela.id];
    const porParcela = await this.deps.livro.baixasPorParcela(tx, { organizacaoId, parcelaIds });
    const tetos = await this.deps.excessos.tetosVigentes(tx, { organizacaoId, tituloId: titulo.id });
    const limite = new LimiteDoAprovado(ToleranciaDeBaixa.da(parcela));
    return {
      limite: new LimiteComTeto(limite, tetoDa(parcela.id, tetos)),
      anteriores: porParcela.get(parcela.id) ?? [],
    };
  }

  private async semAprovacao(tx: Tx, conferida: PagamentoConferido): Promise<LimitePreparado> {
    const { pedido, titulo, parcelas, parcela } = conferida;
    const { organizacaoId } = pedido.ator;
    const valorDoTitulo = valorDasParcelas(parcelas);
    const faixas = await this.faixasDo(tx, conferida, valorDoTitulo);
    const parcelaIds = parcelas.map(({ id }) => id);
    const porParcela = await this.deps.livro.baixasPorParcela(tx, { organizacaoId, parcelaIds });
    const tetos = await this.deps.excessos.tetosVigentes(tx, { organizacaoId, tituloId: titulo.id });
    const outras = parcelaIds
      .filter((id) => id !== parcela.id)
      .map((id) => ({ encargos: encargosDas(porParcela.get(id) ?? []), teto: tetoDa(id, tetos) }));
    const tolerancia = ToleranciaDeBaixa.da(parcela);
    const encargosDasOutras = separarPorTeto(outras);
    const limite = new LimiteSemAprovacao({ valorDoTitulo, encargosDasOutras, faixas, tolerancia });
    return {
      limite: new LimiteComTeto(limite, tetoDa(parcela.id, tetos)),
      anteriores: porParcela.get(parcela.id) ?? [],
    };
  }

  private async faixasDo(
    tx: Tx,
    { pedido, titulo }: PagamentoConferido,
    valorTotal: Dinheiro,
  ): Promise<FaixasDoTitulo> {
    const { organizacaoId } = pedido.ator;
    const rateio = await this.deps.titulos.rateioDo(tx, { organizacaoId, id: titulo.id });
    return this.deps.alcada.faixasPara(tx, {
      organizacaoId,
      titulo: { tipo: titulo.tipo, valorTotal, rateio },
    });
  }
}
