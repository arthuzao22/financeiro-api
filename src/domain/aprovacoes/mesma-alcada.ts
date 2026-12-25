import type { DadosDoNivel } from './nivel.js';

/** Por qual regra a aprovação corre e os níveis dela. */
export interface AlcadaComparada {
  readonly regra: { readonly id: string };
  readonly niveis: readonly DadosDoNivel[];
}

/** O nível como texto; a ordem das pessoas não muda quem decide. */
const nivelEmTexto = ({ ordem, aprovacoesMinimas, usuarioIds, papel }: DadosDoNivel): string =>
  JSON.stringify([ordem, aprovacoesMinimas, usuarioIds.toSorted(), papel]);

const niveisEmTexto = (niveis: readonly DadosDoNivel[]): string =>
  JSON.stringify(niveis.toSorted((a, b) => a.ordem - b.ordem).map(nivelEmTexto));

/** "A mesma regra" da D76 (b): o id não basta, porque corrigir os níveis da regra mantém o id. */
export function mesmaAlcada(a: AlcadaComparada, b: AlcadaComparada): boolean {
  return a.regra.id === b.regra.id && niveisEmTexto(a.niveis) === niveisEmTexto(b.niveis);
}
