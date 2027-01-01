import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { FimDaRecorrencia } from './fim-da-recorrencia.js';
import type { Frequencia } from './frequencia.js';
import { type CamposDaFrequencia, montarFrequencia } from './montador-de-frequencia.js';

export interface CamposDaRecorrencia extends CamposDaFrequencia {
  readonly fim: DataDeNegocio | null;
  readonly ocorrenciasMax: number | null;
}

/** As datas de vencimento de uma recorrência. Não conhece pausa nem antecedência: quem chama diz de onde seguir. */
export class GeradorDeDatas {
  private constructor(
    private readonly inicio: DataDeNegocio,
    private readonly frequencia: Frequencia,
    private readonly fim: FimDaRecorrencia,
  ) {}

  /** Campos incoerentes → 422 `recorrencia_invalida`, com `detalhes.motivo`. */
  static criar(campos: CamposDaRecorrencia): GeradorDeDatas {
    return new GeradorDeDatas(campos.inicio, montarFrequencia(campos), FimDaRecorrencia.criar(campos));
  }

  /**
   * A primeira data em `data` ou depois dela; nula se a recorrência acabou, pela data final ou pelas `geradas`.
   * Ao retomar, parta do maior entre hoje e a próxima data que estava marcada: o que venceu na pausa não é
   * gerado, e o que já foi gerado com antecedência não se repete.
   */
  aPartirDe(data: DataDeNegocio, geradas: number): DataDeNegocio | null {
    if (this.fim.esgotou(geradas)) return null;
    const proxima = this.primeiraDesde(data);
    return this.fim.permite(proxima) ? proxima : null;
  }

  /** A seguinte a `data`, que acabou de ser gerada e já conta em `geradas`. */
  depoisDe(data: DataDeNegocio, geradas: number): DataDeNegocio | null {
    return this.aPartirDe(data.somarDias(1), geradas);
  }

  private primeiraDesde(data: DataDeNegocio): DataDeNegocio {
    if (!data.maiorQue(this.inicio)) return this.inicio;
    const indice = this.frequencia.indicePerto(this.inicio, data);
    const candidata = this.frequencia.dataDe(this.inicio, indice);
    return candidata.menorQue(data) ? this.frequencia.dataDe(this.inicio, indice + 1) : candidata;
  }
}
