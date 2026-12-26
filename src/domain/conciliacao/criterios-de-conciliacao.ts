import { DataProximaCriterio } from './criterios/data-proxima.criterio.js';
import { TextoSemelhanteCriterio } from './criterios/texto-semelhante.criterio.js';
import { ValorExatoCriterio } from './criterios/valor-exato.criterio.js';
import { JANELA_PADRAO_EM_DIAS } from './pesos-da-conciliacao.js';

/**
 * As partes da nota. Cada uma tem a sua forma porque trabalha num momento: a data e o valor escolhem as
 * candidatas de um dia, e o texto compara cada linha com as que sobraram.
 */
export interface CriteriosDeConciliacao {
  readonly valor: ValorExatoCriterio;
  readonly data: DataProximaCriterio;
  readonly texto: TextoSemelhanteCriterio;
}

export const criteriosDeConciliacao = (janelaEmDias = JANELA_PADRAO_EM_DIAS): CriteriosDeConciliacao => ({
  valor: new ValorExatoCriterio(),
  data: new DataProximaCriterio(janelaEmDias),
  texto: new TextoSemelhanteCriterio(),
});
