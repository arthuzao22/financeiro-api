/** Naturezas da categoria (espelham o CHECK `*_natureza_ck` da migration 04, `docs/02` §4). */
export const NATUREZAS = [
  'receita',
  'deducao',
  'custo',
  'despesa',
  'financeira',
  'imposto_lucro',
  'patrimonial',
] as const;

export type CodigoDeNatureza = (typeof NATUREZAS)[number];

/** A única natureza que fica fora da DRE (movimentações entre contas, empréstimos, aportes). */
const FORA_DA_DRE: CodigoDeNatureza = 'patrimonial';

/**
 * Natureza de uma categoria (P10). A analítica de natureza que entra na DRE exige linha da DRE;
 * a patrimonial nunca tem (CHECK `*_linha_dre_ck`).
 */
export class Natureza {
  private constructor(readonly codigo: CodigoDeNatureza) {}

  static de(codigo: CodigoDeNatureza): Natureza {
    return new Natureza(codigo);
  }

  exigeLinhaDre(): boolean {
    return this.codigo !== FORA_DA_DRE;
  }
}
