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
import type {
  ParcelaParaBaixa,
  TituloParaBaixa,
  TituloSobBaixaService,
} from '../../titulos/services/titulo-sob-baixa.service.js';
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

/** A parcela que se vai baixar e o título dela; `parcelas` = todas as não canceladas. */
export interface ParcelaALimitar {
  readonly organizacaoId: string;
  readonly titulo: Pick<TituloParaBaixa, 'id' | 'tipo' | 'aprovadoEm'>;
  readonly parcelas: readonly ParcelaParaBaixa[];
  readonly parcela: ParcelaParaBaixa;
}

const NAO_CONFERE: LimitePreparado = { limite: SEM_LIMITE, anteriores: [] };

const tetoDa = (parcelaId: string, tetos: TetosPorParcela): Dinheiro =>
  tetos.get(parcelaId) ?? Dinheiro.zero();

/**
 * Qual limite de multa e juros vale para a baixa (D69, D75). Só trava e lê: a recusa fica com quem chama. A
 * montagem é uma só; o que muda é a `alcada`, dada na composição: para baixar e pedir o excesso, com o
 * título, as parcelas e a conta já travados, ela trava o módulo e as regras; para a prévia, nada é travado.
 */
export class LimiteDaBaixaService {
  constructor(private readonly deps: DependenciasDoLimiteDaBaixa) {}

  /**
   * Para baixar ou pedir o excesso; a recusa vem depois da trava do vínculo. Não aprovado e sem encargo: nada
   * a conferir, nem regra ou teto lido (D75 c).
   */
  async preparar(tx: Tx, conferida: BaixaConferida<PagamentoPretendido>): Promise<LimitePreparado> {
    const { pedido, titulo, parcelas, parcela, baixa } = conferida;
    const { multa, juros } = baixa.alocacao;
    if (titulo.aprovadoEm === null && multa.somar(juros).ehZero()) return NAO_CONFERE;
    return this.limiteDe(tx, { organizacaoId: pedido.ator.organizacaoId, titulo, parcelas, parcela });
  }

  /**
   * O limite, com ou sem encargo na baixa. Título a receber: nenhum, nada lido (D80 d). A pagar e aprovado: a
   * tolerância da D69. Não aprovado: o limite da D75, pelo módulo e pelas regras. Nos dois, o teto aprovado
   * da parcela, se for maior (D72 a).
   */
  async limiteDe(tx: Tx, alvo: ParcelaALimitar): Promise<LimitePreparado> {
    if (alvo.titulo.tipo === 'receber') return NAO_CONFERE;
    return alvo.titulo.aprovadoEm === null ? this.semAprovacao(tx, alvo) : this.doAprovado(tx, alvo);
  }

  private async doAprovado(
    tx: Tx,
    { organizacaoId, titulo, parcela }: ParcelaALimitar,
  ): Promise<LimitePreparado> {
    const parcelaIds = [parcela.id];
    const porParcela = await this.deps.livro.baixasPorParcela(tx, { organizacaoId, parcelaIds });
    const tetos = await this.deps.excessos.tetosVigentes(tx, { organizacaoId, tituloIds: [titulo.id] });
    const limite = new LimiteDoAprovado(ToleranciaDeBaixa.da(parcela));
    return {
      limite: new LimiteComTeto(limite, tetoDa(parcela.id, tetos)),
      anteriores: porParcela.get(parcela.id) ?? [],
    };
  }

  private async semAprovacao(tx: Tx, alvo: ParcelaALimitar): Promise<LimitePreparado> {
    const { organizacaoId, titulo, parcelas, parcela } = alvo;
    const valorDoTitulo = valorDasParcelas(parcelas);
    const faixas = await this.faixasDo(tx, alvo, valorDoTitulo);
    const parcelaIds = parcelas.map(({ id }) => id);
    const porParcela = await this.deps.livro.baixasPorParcela(tx, { organizacaoId, parcelaIds });
    const tetos = await this.deps.excessos.tetosVigentes(tx, { organizacaoId, tituloIds: [titulo.id] });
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
    { organizacaoId, titulo }: ParcelaALimitar,
    valorTotal: Dinheiro,
  ): Promise<FaixasDoTitulo> {
    const rateio = await this.deps.titulos.rateioDo(tx, { organizacaoId, id: titulo.id });
    return this.deps.alcada.faixasPara(tx, {
      organizacaoId,
      titulo: { tipo: titulo.tipo, valorTotal, rateio },
    });
  }
}
