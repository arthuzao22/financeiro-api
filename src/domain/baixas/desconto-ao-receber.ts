import type { TipoDoTitulo } from '../titulos/titulo.maquina.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import type { Baixa } from './baixa.js';
import { encargosSugeridos, type ParcelaComEncargos, type PrincipalNaData } from './baixa-sugerida.js';

/** A parcela e o tipo do título dela: a D89 só vale ao receber. */
export interface ParcelaDoTipo {
  readonly tipo: TipoDoTitulo;
  readonly parcela: ParcelaComEncargos;
}

export interface DescontoAcimaDoSugerido {
  readonly sugerido: Dinheiro;
  readonly informado: Dinheiro;
}

/**
 * O maior desconto aceito sem justificativa (D89): o que a regra da parcela sugere para este principal nesta
 * data, zero em baixa parcial ou fora do prazo. `null` = ao pagar, nunca exige. Principal já conferido, como
 * em `encargosSugeridos`.
 */
export function descontoSemJustificativa(
  { tipo, parcela }: ParcelaDoTipo,
  pagamento: PrincipalNaData,
): Dinheiro | null {
  return tipo === 'receber' ? encargosSugeridos(parcela, pagamento).desconto : null;
}

/** O desconto que só passa com justificativa, ou `null`. A baixa vem de `Baixa.registrar`. */
export function descontoAcimaDoSugerido(
  daParcela: ParcelaDoTipo,
  { alocacao, data }: Pick<Baixa, 'alocacao' | 'data'>,
): DescontoAcimaDoSugerido | null {
  const { principal, desconto: informado } = alocacao;
  const sugerido = descontoSemJustificativa(daParcela, { principal, data });
  return sugerido !== null && informado.maiorQue(sugerido) ? { sugerido, informado } : null;
}
