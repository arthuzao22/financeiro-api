import { ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';

/** O mesmo teto das parcelas de um título (D50 a; D114). */
export const MAXIMO_DE_OCORRENCIAS = 360;

export interface CamposDoFim {
  readonly inicio: DataDeNegocio;
  /** O último vencimento possível; o próprio dia vale. */
  readonly fim: DataDeNegocio | null;
  readonly ocorrenciasMax: number | null;
}

/** Até uma data, ou até uma quantidade de títulos gerados, ou sem fim. Nunca os dois limites. */
export class FimDaRecorrencia {
  private constructor(
    private readonly fim: DataDeNegocio | null,
    private readonly ocorrenciasMax: number | null,
  ) {}

  /** Recusa → 422 `recorrencia_invalida`, com `detalhes.motivo`. */
  static criar({ inicio, fim, ocorrenciasMax }: CamposDoFim): FimDaRecorrencia {
    if (fim !== null && ocorrenciasMax !== null) FimDaRecorrencia.recusar('fim_e_quantidade');
    if (fim?.menorQue(inicio) === true) FimDaRecorrencia.recusar('fim_antes_do_inicio');
    if (ocorrenciasMax !== null && !FimDaRecorrencia.cabe(ocorrenciasMax)) {
      FimDaRecorrencia.recusar('quantidade_fora_da_faixa');
    }
    return new FimDaRecorrencia(fim, ocorrenciasMax);
  }

  /** `geradas` são os títulos já gerados: a data pulada numa pausa não gasta a quantidade. */
  esgotou(geradas: number): boolean {
    return this.ocorrenciasMax !== null && geradas >= this.ocorrenciasMax;
  }

  permite(data: DataDeNegocio): boolean {
    return this.fim === null || !data.maiorQue(this.fim);
  }

  /** O fim de um período, exclusivo, sem passar da data final. */
  limitar(ate: DataDeNegocio): DataDeNegocio {
    return this.fim !== null && ate.maiorQue(this.fim) ? this.fim.somarDias(1) : ate;
  }

  private static cabe(quantidade: number): boolean {
    return Number.isSafeInteger(quantidade) && quantidade >= 1 && quantidade <= MAXIMO_DE_OCORRENCIAS;
  }

  private static recusar(motivo: string): never {
    throw new ErroRegra('recorrencia_invalida', { motivo });
  }
}
