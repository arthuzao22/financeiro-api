import type { DataDeNegocio } from '../../valores/data-de-negocio.js';
import type { Dinheiro } from '../../valores/dinheiro.js';
import type { Candidata } from '../candidata.js';
import { PONTOS_DO_VALOR } from '../pesos-da-conciliacao.js';

/** RN-20: mesmo valor e mesmo sinal, até o centavo, ou não é sugerida. */
export class ValorExatoCriterio {
  readonly pontos = PONTOS_DO_VALOR;

  chaveDe(valor: Dinheiro): bigint {
    return valor.centavos;
  }

  /** As chaves das linhas desta data que a candidata atende, sem repetir. */
  chavesDa(candidata: Candidata, data: DataDeNegocio): ReadonlySet<bigint> {
    return new Set(candidata.valoresEm(data).map((valor) => this.chaveDe(valor)));
  }
}
