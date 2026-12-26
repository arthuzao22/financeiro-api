import type { CodigoDeNatureza } from '../plano-de-contas/natureza.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import { exigirDataEfetiva } from './data-efetiva.js';
import type { Movimentacao, Sentido } from './movimentacao.js';

/** As movimentações de uma conta só, sem título: classificadas direto numa categoria (D84 c). */
export const TIPOS_DE_AVULSA = ['tarifa', 'rendimento', 'ajuste_saldo'] as const;
export type TipoDeAvulsa = (typeof TIPOS_DE_AVULSA)[number];

type DeSentidoFixo = Exclude<TipoDeAvulsa, 'ajuste_saldo'>;

interface DadosComuns {
  readonly contaId: string;
  readonly valor: Dinheiro;
  readonly data: DataDeNegocio;
}

/** O sentido só é informado no ajuste; na tarifa e no rendimento, o tipo já diz. */
export type DadosDaAvulsa = DadosComuns &
  ({ readonly tipo: DeSentidoFixo } | { readonly tipo: 'ajuste_saldo'; readonly sentido: Sentido });

/** O que cada tipo pede e como aparece na auditoria. */
interface RegraDaAvulsa {
  readonly naturezaExigida: CodigoDeNatureza;
  readonly acao: string;
}

const REGRAS: Readonly<Record<TipoDeAvulsa, RegraDaAvulsa>> = {
  tarifa: { naturezaExigida: 'financeira', acao: 'movimentacao.lancar_tarifa' },
  rendimento: { naturezaExigida: 'financeira', acao: 'movimentacao.lancar_rendimento' },
  ajuste_saldo: { naturezaExigida: 'patrimonial', acao: 'movimentacao.ajustar_saldo' },
};

const SENTIDO_FIXO: Readonly<Record<DeSentidoFixo, Sentido>> = { tarifa: 'saida', rendimento: 'entrada' };

export interface MovimentacaoAvulsa extends Movimentacao {
  readonly tipo: TipoDeAvulsa;
}

/**
 * Tarifa, rendimento ou ajuste de saldo (D84 c, d, e). A DRE conta pela data efetiva: não há competência. A
 * categoria, a conta e a justificativa do ajuste são conferidas no service.
 */
export class Avulsa {
  private constructor(
    readonly movimentacao: MovimentacaoAvulsa,
    readonly naturezaExigida: CodigoDeNatureza,
    readonly acao: string,
  ) {}

  /** 422 `data_efetiva_futura`. O valor zero o validator já recusou (400): aqui é erro de programação. */
  static lancar(dados: DadosDaAvulsa, hoje: DataDeNegocio): Avulsa {
    const { tipo, contaId, valor, data } = dados;
    exigirDataEfetiva(data, hoje);
    if (valor.ehZero() || valor.ehNegativo()) throw new Error('Avulsa: valor não positivo.');
    const sentido = dados.tipo === 'ajuste_saldo' ? dados.sentido : SENTIDO_FIXO[dados.tipo];
    const { naturezaExigida, acao } = REGRAS[tipo];
    return new Avulsa({ tipo, contaId, valor, sentido, dataEfetiva: data }, naturezaExigida, acao);
  }
}
