import { encargosDas, type BaixaDaParcela } from '../../../domain/baixas/baixa-da-parcela.js';
import { SEM_LIMITE, type LimiteDeEncargos } from '../../../domain/baixas/limite-de-encargos.js';
import { LimiteSemAprovacao } from '../../../domain/baixas/limite-sem-aprovacao.js';
import { ToleranciaDeBaixa } from '../../../domain/baixas/tolerancia-de-baixa.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { AlcadaService } from '../../aprovacoes/services/alcada.service.js';
import type { LivroDaBaixaService } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { TituloSobBaixaService } from '../../titulos/services/titulo-sob-baixa.service.js';
import type { BaixaConferida } from './conferencia-da-baixa.js';

export interface DependenciasDoLimiteDaBaixa {
  readonly alcada: Pick<AlcadaService, 'faixasPara'>;
  readonly titulos: Pick<TituloSobBaixaService, 'rateioDo'>;
  readonly livro: Pick<LivroDaBaixaService, 'baixasPorParcela'>;
}

/** O limite da parcela e as baixas não estornadas dela, para `limite.exigir(anteriores, atual)`. */
export interface LimitePreparado {
  readonly limite: LimiteDeEncargos;
  readonly anteriores: readonly BaixaDaParcela[];
}

const NAO_CONFERE: LimitePreparado = { limite: SEM_LIMITE, anteriores: [] };

/**
 * Qual limite de multa e juros vale para a baixa (D69, D75), com o título, as parcelas e a conta já travados.
 * Só trava e lê: a recusa fica com quem chama, depois da trava do vínculo.
 */
export class LimiteDaBaixaService {
  constructor(private readonly deps: DependenciasDoLimiteDaBaixa) {}

  /**
   * Título aprovado: a tolerância da D69. Não aprovado e com multa ou juros: o limite da D75, com o módulo e as
   * regras travados. Não aprovado e sem encargo: nada a conferir, nem regra lida (D75 c).
   */
  async preparar(tx: Tx, conferida: BaixaConferida): Promise<LimitePreparado> {
    if (conferida.titulo.aprovadoEm !== null) return this.doAprovado(tx, conferida);
    const { multa, juros } = conferida.baixa.alocacao;
    return multa.somar(juros).ehZero() ? NAO_CONFERE : this.semAprovacao(tx, conferida);
  }

  private async doAprovado(tx: Tx, { pedido, parcela }: BaixaConferida): Promise<LimitePreparado> {
    const { organizacaoId } = pedido.ator;
    const parcelaIds = [parcela.id];
    const porParcela = await this.deps.livro.baixasPorParcela(tx, { organizacaoId, parcelaIds });
    return { limite: ToleranciaDeBaixa.da(parcela), anteriores: porParcela.get(parcela.id) ?? [] };
  }

  private async semAprovacao(tx: Tx, conferida: BaixaConferida): Promise<LimitePreparado> {
    const { pedido, titulo, parcelas, parcela } = conferida;
    const { organizacaoId } = pedido.ator;
    const valorTotal = parcelas.reduce((total, { valor }) => total.somar(valor), Dinheiro.zero());
    const rateio = await this.deps.titulos.rateioDo(tx, { organizacaoId, id: titulo.id });
    const naAlcada = { tipo: titulo.tipo, valorTotal, rateio };
    const faixas = await this.deps.alcada.faixasPara(tx, { organizacaoId, titulo: naAlcada });
    const parcelaIds = parcelas.map(({ id }) => id);
    const porParcela = await this.deps.livro.baixasPorParcela(tx, { organizacaoId, parcelaIds });
    const dasOutras = [...porParcela].filter(([id]) => id !== parcela.id).flatMap(([, baixas]) => baixas);
    const limite = new LimiteSemAprovacao({
      valorDoTitulo: valorTotal,
      encargosDasOutras: encargosDas(dasOutras),
      faixas,
      tolerancia: ToleranciaDeBaixa.da(parcela),
    });
    return { limite, anteriores: porParcela.get(parcela.id) ?? [] };
  }
}
