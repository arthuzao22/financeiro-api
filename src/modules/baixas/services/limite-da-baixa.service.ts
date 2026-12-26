import { SEM_LIMITE } from '../../../domain/baixas/limite-de-encargos.js';
import { valorDasParcelas } from '../../../domain/titulos/valor-das-parcelas.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { AlcadaService, FaixasPorTitulo } from '../../aprovacoes/services/alcada.service.js';
import type { PedidosDeExcessoService } from '../../aprovacoes/services/pedidos-de-excesso.service.js';
import type { LivroDaBaixaService } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type {
  ParcelaParaBaixa,
  TituloParaBaixa,
  TituloSobBaixaService,
} from '../../titulos/services/titulo-sob-baixa.service.js';
import type { BaixaConferida, TituloConferido } from './itens-da-baixa.js';
import {
  type EncargosGravados,
  type LimiteComId,
  type LimitePreparado,
  limitesDoAprovado,
  limitesSemAprovacao,
  type TituloALimitar,
} from './limites-do-titulo.js';

export type { LimitePreparado };

export interface DependenciasDoLimiteDaBaixa {
  readonly alcada: Pick<AlcadaService, 'faixasDeVarios'>;
  readonly titulos: Pick<TituloSobBaixaService, 'rateiosDe'>;
  readonly livro: Pick<LivroDaBaixaService, 'baixasPorParcela'>;
  readonly excessos: Pick<PedidosDeExcessoService, 'tetosVigentes'>;
}

/** Id da parcela → o limite dela. */
export type LimitesPorParcela = ReadonlyMap<string, LimitePreparado>;

export interface BaixasALimitar {
  readonly organizacaoId: string;
  readonly titulos: readonly TituloConferido[];
}

/** A parcela que se vai baixar sozinha e o título dela; `parcelas` = todas as não canceladas. */
export interface ParcelaALimitar extends Pick<TituloALimitar, 'titulo' | 'parcelas'> {
  readonly organizacaoId: string;
  readonly parcela: ParcelaParaBaixa;
}

const NAO_CONFERE: LimitePreparado = { limite: SEM_LIMITE, anteriores: [] };

const encargosDa = ({ baixa: { alocacao } }: BaixaConferida): Dinheiro =>
  alocacao.multa.somar(alocacao.juros);

/** A receber (D80 d) ou não aprovado e sem encargo (D75 c): nada a conferir, e o zero não muda as outras. */
const dispensada = ({ tipo, aprovadoEm }: TituloParaBaixa, encargos: Dinheiro): boolean =>
  tipo === 'receber' || (aprovadoEm === null && encargos.ehZero());

const parcelasDispensadas = ({ titulo, baixas }: TituloConferido): readonly string[] =>
  baixas.filter((conferida) => dispensada(titulo, encargosDa(conferida))).map(({ parcela }) => parcela.id);

function aLimitar({ titulo, parcelas, baixas }: TituloConferido): TituloALimitar {
  const itens = baixas
    .map((conferida) => ({ parcela: conferida.parcela, encargos: encargosDa(conferida) }))
    .filter(({ encargos }) => !dispensada(titulo, encargos));
  return { titulo, parcelas, itens };
}

/** No aprovado contam só as parcelas do pedido; no outro, todas. */
const parcelasALer = ({ titulo, parcelas, itens }: TituloALimitar): readonly string[] =>
  (titulo.aprovadoEm === null ? parcelas : itens.map(({ parcela }) => parcela)).map(({ id }) => id);

function limitesDo(alvo: TituloALimitar, gravados: EncargosGravados, faixas: FaixasPorTitulo): LimiteComId[] {
  const { id, aprovadoEm } = alvo.titulo;
  if (aprovadoEm !== null) return limitesDoAprovado(alvo, gravados);
  const doTitulo = faixas.get(id);
  if (doTitulo === undefined) throw new Error('Título não aprovado sem as faixas de aprovação.');
  return limitesSemAprovacao(alvo, gravados, doTitulo);
}

/** Falha fechada: sem o dado, erro, nunca parcela sem limite. */
export function limiteDaParcela(limites: LimitesPorParcela, parcelaId: string): LimitePreparado {
  const limite = limites.get(parcelaId);
  if (limite === undefined) throw new Error('Parcela sem o limite preparado.');
  return limite;
}

/**
 * Qual limite de multa e juros vale para a baixa (D69, D75, D82 f). Só trava e lê: a recusa fica com quem
 * chama. A montagem é uma só; o que muda é a `alcada`, dada na composição: para baixar e pedir o excesso,
 * com os títulos, as parcelas e a conta já travados, ela trava o módulo e as regras; para a prévia, nada.
 */
export class LimiteDaBaixaService {
  constructor(private readonly deps: DependenciasDoLimiteDaBaixa) {}

  /**
   * Para baixar ou pedir o excesso; a recusa vem depois da trava do vínculo. Toda parcela do pedido vem, cada
   * uma com o limite do estado final do título. Não aprovado e sem encargo: nem regra ou teto lido (D75 c).
   */
  async preparar(tx: Tx, { organizacaoId, titulos }: BaixasALimitar): Promise<LimitesPorParcela> {
    const lidos = await this.limitesDe(tx, organizacaoId, titulos.map(aLimitar));
    const semLimite = titulos.flatMap(parcelasDispensadas).map((id) => [id, NAO_CONFERE] as const);
    return new Map([...semLimite, ...lidos]);
  }

  /** O de uma parcela paga sozinha, com ou sem encargo na baixa. */
  async limiteDe(tx: Tx, alvo: ParcelaALimitar): Promise<LimitePreparado> {
    const { organizacaoId, titulo, parcelas, parcela } = alvo;
    if (titulo.tipo === 'receber') return NAO_CONFERE;
    const itens = [{ parcela, encargos: Dinheiro.zero() }];
    const limites = await this.limitesDe(tx, organizacaoId, [{ titulo, parcelas, itens }]);
    return limiteDaParcela(limites, parcela.id);
  }

  /**
   * Título a receber: nenhum, nada lido (D80 d). A pagar e aprovado: a tolerância da D69. Não aprovado: o
   * limite da D75, pelo módulo e pelas regras. Uma leitura de cada tipo para todos os títulos.
   */
  private async limitesDe(
    tx: Tx,
    organizacaoId: string,
    titulos: readonly TituloALimitar[],
  ): Promise<LimitesPorParcela> {
    const aPagar = titulos.filter(({ titulo, itens }) => titulo.tipo === 'pagar' && itens.length > 0);
    if (aPagar.length === 0) return new Map();
    const semAprovacao = aPagar.filter(({ titulo }) => titulo.aprovadoEm === null);
    const faixas = await this.faixasDos(tx, organizacaoId, semAprovacao);
    const parcelaIds = aPagar.flatMap(parcelasALer);
    const baixas = await this.deps.livro.baixasPorParcela(tx, { organizacaoId, parcelaIds });
    const tituloIds = aPagar.map(({ titulo }) => titulo.id);
    const tetos = await this.deps.excessos.tetosVigentes(tx, { organizacaoId, tituloIds });
    return new Map(aPagar.flatMap((alvo) => limitesDo(alvo, { baixas, tetos }, faixas)));
  }

  /** Sem nenhum título, não trava o módulo nem as regras. */
  private async faixasDos(
    tx: Tx,
    organizacaoId: string,
    alvos: readonly TituloALimitar[],
  ): Promise<FaixasPorTitulo> {
    if (alvos.length === 0) return new Map();
    const ids = alvos.map(({ titulo }) => titulo.id);
    const rateios = await this.deps.titulos.rateiosDe(tx, { organizacaoId, ids });
    const titulos = new Map(
      alvos.map(({ titulo: { id, tipo }, parcelas }) => [
        id,
        { tipo, valorTotal: valorDasParcelas(parcelas), rateio: rateios.get(id) ?? [] },
      ]),
    );
    return this.deps.alcada.faixasDeVarios(tx, { organizacaoId, titulos });
  }
}
