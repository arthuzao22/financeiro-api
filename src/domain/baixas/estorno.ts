import { ErroConflito, ErroRegra } from '../../shared/errors/index.js';
import {
  situacaoApos,
  type PrincipalDaParcela,
  type SituacaoDoPrincipal,
} from '../titulos/situacao-da-parcela.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import { exigirDataEfetiva } from './data-efetiva.js';
import { sentidoInverso, type Movimentacao } from './movimentacao.js';

export interface MovimentacaoGravada extends Movimentacao {
  /** O estorno dela (quem a aponta por `estorno_de_id`), ou `null`. */
  readonly estornoId: string | null;
}

export interface DataDoEstorno {
  readonly data: DataDeNegocio;
  readonly hoje: DataDeNegocio;
}

/** A parcela depois de devolver o principal de uma baixa. */
export interface ParcelaReaberta {
  readonly valorBaixado: Dinheiro;
  readonly situacao: SituacaoDoPrincipal;
}

/**
 * Correção do livro (RN-04): o original nunca muda; entra uma movimentação inversa, de mesma conta e
 * mesmo valor, na data do estorno. Sempre por inteiro. Pura; a justificativa é do service (RN-17).
 */
export class Estorno {
  private constructor(readonly movimentacoes: readonly Movimentacao[]) {}

  /**
   * `originais`: a movimentação ou, na transferência, as duas pernas (uma não é desfeita sem a outra).
   * Recusa, nesta ordem: `data_efetiva_futura`; `estorno_nao_estornavel`; `estorno_intragrupo` (o outro
   * lado está em outra empresa: S9); `estorno_existente` (409) com `detalhes.estornoId`;
   * `estorno_antes_da_movimentacao` com `detalhes.dataEfetiva`.
   */
  static de(originais: readonly MovimentacaoGravada[], { data, hoje }: DataDoEstorno): Estorno {
    Estorno.exigirCompleto(originais);
    exigirDataEfetiva(data, hoje);
    for (const original of originais) Estorno.conferir(original, data);
    return new Estorno(
      originais.map(({ contaId, sentido, valor }) => ({
        contaId,
        tipo: 'estorno',
        sentido: sentidoInverso(sentido),
        valor,
        dataEfetiva: data,
      })),
    );
  }

  /** O principal da baixa volta a ser devido. */
  static reabrir(parcela: PrincipalDaParcela, principal: Dinheiro): ParcelaReaberta {
    const valorBaixado = parcela.valorBaixado.subtrair(principal);
    return { valorBaixado, situacao: situacaoApos({ valorBaixado, valor: parcela.valor }) };
  }

  private static conferir(original: MovimentacaoGravada, data: DataDeNegocio): void {
    if (original.tipo === 'estorno') throw new ErroRegra('estorno_nao_estornavel');
    if (original.tipo === 'intragrupo') throw new ErroRegra('estorno_intragrupo');
    const { estornoId } = original;
    if (estornoId !== null) throw new ErroConflito('estorno_existente', { estornoId });
    if (data.menorQue(original.dataEfetiva)) {
      const dataEfetiva = original.dataEfetiva.paraTexto();
      throw new ErroRegra('estorno_antes_da_movimentacao', { dataEfetiva });
    }
  }

  /** Quem lê o livro traz a movimentação ou o par inteiro: o contrário é erro de programação (500). */
  private static exigirCompleto(originais: readonly MovimentacaoGravada[]): void {
    const [primeira, segunda, ...outras] = originais;
    if (primeira === undefined) throw new Error('Estorno: movimentação ausente.');
    const ehTransferencia = primeira.tipo === 'transferencia';
    const completa = ehTransferencia ? Estorno.formamPar(primeira, segunda) : segunda === undefined;
    if (!completa || outras.length > 0) throw new Error('Estorno: transferência sem as duas pernas.');
  }

  private static formamPar(uma: MovimentacaoGravada, outra: MovimentacaoGravada | undefined): boolean {
    return (
      outra?.tipo === 'transferencia' &&
      outra.sentido === sentidoInverso(uma.sentido) &&
      outra.valor.igual(uma.valor)
    );
  }
}
