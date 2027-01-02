import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { FimDaRecorrencia } from './fim-da-recorrencia.js';
import type { Frequencia } from './frequencia.js';
import { type CamposDaFrequencia, montarFrequencia } from './montador-de-frequencia.js';

export interface CamposDaRecorrencia extends CamposDaFrequencia {
  readonly fim: DataDeNegocio | null;
  readonly ocorrenciasMax: number | null;
}

export interface PeriodoDeDatas {
  readonly desde: DataDeNegocio;
  /** Exclusiva. */
  readonly ate: DataDeNegocio;
}

/** As datas de um período, com só as primeiras por extenso. */
export interface DatasDoPeriodo {
  readonly primeiras: readonly DataDeNegocio[];
  readonly total: number;
  readonly ultima: DataDeNegocio | null;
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

  /** Conta pelos índices, e só monta até `limite` datas: o período pode ter milhares. Não olha a quantidade. */
  entre({ desde, ate }: PeriodoDeDatas, limite: number): DatasDoPeriodo {
    const primeiro = this.indiceDesde(desde);
    const total = Math.max(0, this.indiceDesde(this.fim.limitar(ate)) - primeiro);
    const primeiras = Array.from({ length: Math.min(total, limite) }, (_nada, posicao) =>
      this.dataDe(primeiro + posicao),
    );
    return { primeiras, total, ultima: total === 0 ? null : this.dataDe(primeiro + total - 1) };
  }

  private primeiraDesde(data: DataDeNegocio): DataDeNegocio {
    return this.dataDe(this.indiceDesde(data));
  }

  private dataDe(indice: number): DataDeNegocio {
    return this.frequencia.dataDe(this.inicio, indice);
  }

  /** O índice da primeira data em `data` ou depois dela. */
  private indiceDesde(data: DataDeNegocio): number {
    if (!data.maiorQue(this.inicio)) return 0;
    const indice = this.frequencia.indicePerto(this.inicio, data);
    return this.dataDe(indice).menorQue(data) ? indice + 1 : indice;
  }
}
