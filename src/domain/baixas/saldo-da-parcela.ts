import { ErroRegra } from '../../shared/errors/index.js';
import type { PrincipalDaParcela } from '../titulos/situacao-da-parcela.js';
import type { Dinheiro } from '../valores/dinheiro.js';

/** O principal em aberto de uma parcela não cancelada. */
export const saldoDaParcela = ({ valor, valorBaixado }: PrincipalDaParcela): Dinheiro =>
  valor.subtrair(valorBaixado);

/** 0% de tolerância no principal (D69 a) → 422 `baixa_acima_do_saldo` com `detalhes.saldo`. */
export function exigirDentroDoSaldo(principal: Dinheiro, parcela: PrincipalDaParcela): void {
  const saldo = saldoDaParcela(parcela);
  if (principal.maiorQue(saldo)) throw new ErroRegra('baixa_acima_do_saldo', { saldo: saldo.paraDecimal() });
}
