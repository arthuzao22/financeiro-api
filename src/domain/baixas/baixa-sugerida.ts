import type { Encargos, ParcelaDosEncargos, RegraDeEncargos } from '../titulos/regra-de-encargos.js';
import type { PrincipalDaParcela } from '../titulos/situacao-da-parcela.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import { Baixa, valorPagoDa } from './baixa.js';
import { exigirDataEfetiva } from './data-efetiva.js';
import { exigirDentroDoSaldo, saldoDaParcela } from './saldo-da-parcela.js';

export interface ParcelaComEncargos extends PrincipalDaParcela, ParcelaDosEncargos {
  readonly encargos: RegraDeEncargos;
}

/** Quanto do principal se quer quitar, e quando. */
export interface PrincipalNaData {
  readonly principal: Dinheiro;
  readonly data: DataDeNegocio;
}

/**
 * O que a regra da parcela calcula para este principal nesta data. A prévia e a auditoria da baixa usam esta
 * mesma função: quem baixa com os valores da prévia grava informados = sugeridos. Exige
 * 0 < principal ≤ saldo, já conferido (violação = `Error`, 500).
 */
export function encargosSugeridos(parcela: ParcelaComEncargos, pagamento: PrincipalNaData): Encargos {
  return parcela.encargos.calcular(parcela, { ...pagamento, saldoAntes: saldoDaParcela(parcela) });
}

/**
 * A baixa que quita este principal com os encargos sugeridos (S6.5b, D80 i). Recusas, nesta ordem:
 * `data_efetiva_futura`; `baixa_acima_do_saldo`, antes do cálculo, que não aceita principal acima do saldo.
 * Termina em `Baixa.registrar`: o que sai daqui passa pelas mesmas conferências ao baixar.
 */
export function baixaSugerida(
  parcela: ParcelaComEncargos,
  { principal, data }: PrincipalNaData,
  hoje: DataDeNegocio,
): Baixa {
  exigirDataEfetiva(data, hoje);
  exigirDentroDoSaldo(principal, parcela);
  const encargos = encargosSugeridos(parcela, { principal, data });
  return Baixa.registrar(
    parcela,
    { valorPago: valorPagoDa({ principal, ...encargos }), encargos, data },
    hoje,
  );
}
