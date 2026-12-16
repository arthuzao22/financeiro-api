import type { ArvoreDeCategorias, NoDaCategoria } from '../arvore-de-categorias.js';
import type { TipoDeLinhaDre } from '../entrada-do-modelo.js';

/** O que as regras olham de uma linha da DRE da empresa. */
export interface LinhaParaConferir {
  readonly tipo: TipoDeLinhaDre;
  readonly ativo: boolean;
}

/** A árvore JÁ com a proposta e as linhas da DRE da empresa, por id. */
export interface ContextoDaCategoria {
  readonly arvore: ArvoreDeCategorias;
  readonly linhas: ReadonlyMap<string, LinhaParaConferir>;
}

/**
 * Uma regra do plano de contas da empresa (S3.5) sobre a categoria como ficará: devolve o código
 * do erro (422) ou `null` se a proposta passa.
 */
export interface RegraDaCategoria {
  conferir(proposta: NoDaCategoria, contexto: ContextoDaCategoria): string | null;
}

/** O pai da proposta, se ela tem um que existe na árvore. */
export function paiDa(proposta: NoDaCategoria, contexto: ContextoDaCategoria): NoDaCategoria | undefined {
  return proposta.paiId === null ? undefined : contexto.arvore.no(proposta.paiId);
}

/** A linha da DRE da proposta, se ela aponta uma que existe na empresa. */
export function linhaDa(
  proposta: NoDaCategoria,
  contexto: ContextoDaCategoria,
): LinhaParaConferir | undefined {
  return proposta.linhaDreId === null ? undefined : contexto.linhas.get(proposta.linhaDreId);
}
