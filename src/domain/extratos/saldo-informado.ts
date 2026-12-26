import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import { somarValores } from '../valores/somar-valores.js';

/** O saldo que o banco escreveu no arquivo (`LEDGERBAL`) e a data dele. */
export interface SaldoInformado {
  readonly valor: Dinheiro;
  readonly data: DataDeNegocio;
}

/** Saldo na abertura do dia de corte (D48 b). */
export interface AberturaDaConta {
  readonly saldo: Dinheiro;
  readonly corte: DataDeNegocio;
}

export interface LinhaDoSaldo {
  readonly data: DataDeNegocio;
  readonly valor: Dinheiro;
}

export interface ConferenciaDoSaldo {
  readonly calculado: Dinheiro;
  /** Informado menos calculado. Diferente de zero é só aviso: não bloqueia nem cria ajuste. */
  readonly diferenca: Dinheiro;
}

/**
 * Saldo de abertura mais as linhas do extrato até a data do saldo do banco. `linhas` são todas as da conta
 * desde o corte: as já importadas e as novas do arquivo. Saldo de antes do corte não se confere: `null`.
 */
export function conferirSaldoInformado(
  informado: SaldoInformado,
  abertura: AberturaDaConta,
  linhas: readonly LinhaDoSaldo[],
): ConferenciaDoSaldo | null {
  if (informado.data.menorQue(abertura.corte)) return null;
  const ateAData = linhas.filter((linha) => !linha.data.maiorQue(informado.data));
  const calculado = abertura.saldo.somar(somarValores(ateAData.map(({ valor }) => valor)));
  return { calculado, diferenca: informado.valor.subtrair(calculado) };
}
