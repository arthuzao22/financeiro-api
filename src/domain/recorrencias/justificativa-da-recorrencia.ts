import type { TipoDoTitulo } from '../titulos/titulo.maquina.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import type { EncargosDaRecorrencia } from './encargos-da-recorrencia.js';

type Desconto = Pick<EncargosDaRecorrencia, 'desconto' | 'descontoDias'>;

/** Menos dias antes do vencimento: o desconto vale por mais tempo. */
const maisPrazo = (antes: Desconto, depois: Desconto): boolean =>
  antes.descontoDias !== null && depois.descontoDias !== null && depois.descontoDias < antes.descontoDias;

/**
 * Na recorrência a receber, a edição cria ou aumenta o desconto (D118 g, D94 a): valor maior, ou prazo mais
 * longo. Diminuir, tirar ou encurtar o prazo não conta, nem recorrência a pagar.
 */
export function descontoAumentou(tipo: TipoDoTitulo, antes: Desconto, depois: Desconto): boolean {
  if (tipo !== 'receber' || depois.desconto.ehZero()) return false;
  return depois.desconto.maiorQue(antes.desconto) || maisPrazo(antes, depois);
}

/** Na recorrência a receber, o valor fica abaixo do que valia na data (D118 g, D96). */
export function valorDiminuiu(tipo: TipoDoTitulo, antes: Dinheiro, depois: Dinheiro): boolean {
  return tipo === 'receber' && depois.menorQue(antes);
}

/** A receber, retomar que pula data deixa de cobrar o que venceu na pausa (D119 d). */
export function pulouCobranca(tipo: TipoDoTitulo, puladas: readonly unknown[]): boolean {
  return tipo === 'receber' && puladas.length > 0;
}
