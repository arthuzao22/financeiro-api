import { ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import { exigirDataEfetiva } from './data-efetiva.js';
import type { Movimentacao, Sentido } from './movimentacao.js';

export interface DadosDaTransferencia {
  readonly contaOrigemId: string;
  readonly contaDestinoId: string;
  readonly valor: Dinheiro;
  readonly data: DataDeNegocio;
}

/**
 * Dinheiro que troca de conta na mesma empresa: saída e entrada de mesmo valor e data, que somam zero.
 * Não é receita nem despesa (C-02). Que as contas são da empresa é o service que confere.
 */
export class Transferencia {
  private constructor(
    readonly saida: Movimentacao,
    readonly entrada: Movimentacao,
  ) {}

  /** Recusa, nesta ordem: `data_efetiva_futura`; `transferencia_mesma_conta`; `transferencia_sem_valor`. */
  static entre(dados: DadosDaTransferencia, hoje: DataDeNegocio): Transferencia {
    const { contaOrigemId, contaDestinoId, valor, data } = dados;
    exigirDataEfetiva(data, hoje);
    if (contaOrigemId === contaDestinoId) throw new ErroRegra('transferencia_mesma_conta');
    if (valor.ehZero() || valor.ehNegativo()) throw new ErroRegra('transferencia_sem_valor');
    const perna = (contaId: string, sentido: Sentido): Movimentacao => ({
      contaId,
      tipo: 'transferencia',
      sentido,
      valor,
      dataEfetiva: data,
    });
    return new Transferencia(perna(contaOrigemId, 'saida'), perna(contaDestinoId, 'entrada'));
  }
}
