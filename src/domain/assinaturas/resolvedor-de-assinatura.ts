import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Vigencia } from './vigencia.js';

/** Quem assina: a própria empresa ou o grupo econômico (ativo) dela (D16). */
export type TitularDaAssinatura = 'empresa' | 'grupo';

/** O mínimo que o resolvedor precisa de uma assinatura candidata. */
export interface AssinaturaCandidata {
  readonly titular: TitularDaAssinatura;
  readonly vigencia: Vigencia;
}

/**
 * RN-23: uma empresa é coberta por exatamente uma assinatura vigente na data: a do grupo, se a
 * empresa está num grupo ativo com assinatura vigente; senão, a própria. Nunca as duas.
 *
 * Recebe as candidatas (as da empresa e as do grupo ativo dela, como o RLS já entrega) e a data de
 * hoje no fuso da empresa. Sem nenhuma vigente, devolve null (D34: só os módulos sempre ativos).
 * Duas vigentes do mesmo titular não acontecem (exclusion constraint); se vierem, vence a que
 * começou por último, para o resultado não depender da ordem de leitura.
 */
export class ResolvedorDeAssinatura {
  resolver<A extends AssinaturaCandidata>(candidatas: readonly A[], data: DataDeNegocio): A | null {
    const vigentes = candidatas.filter((candidata) => candidata.vigencia.cobre(data));
    return this.maisRecente(vigentes, 'grupo') ?? this.maisRecente(vigentes, 'empresa');
  }

  private maisRecente<A extends AssinaturaCandidata>(
    vigentes: readonly A[],
    titular: TitularDaAssinatura,
  ): A | null {
    const doTitular = vigentes.filter((candidata) => candidata.titular === titular);
    return doTitular.reduce<A | null>((atual, candidata) => {
      if (atual === null || candidata.vigencia.de.maiorQue(atual.vigencia.de)) return candidata;
      return atual;
    }, null);
  }
}
