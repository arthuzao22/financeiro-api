/** O que se olha da árvore de categorias ou de centros de custo. */
export interface ArvoreDeDestinos {
  no(id: string): { readonly paiId: string | null } | undefined;
  filhasDe(id: string): readonly { readonly id: string }[];
}

/** Um nó (com as descendentes) muda de pai: a árvore como está e como ficará, sem ciclo. */
export interface MudancaDeLugar {
  readonly id: string;
  readonly antes: ArvoreDeDestinos;
  readonly depois: ArvoreDeDestinos;
}

/** O nó e todos os pais dele. */
function caminhoDe(arvore: ArvoreDeDestinos, id: string): string[] {
  const caminho: string[] = [];
  let atual: string | null = id;
  while (atual !== null) {
    caminho.push(atual);
    atual = arvore.no(atual)?.paiId ?? null;
  }
  return caminho;
}

/** O nó e as descendentes, sem entrar nos que a regra cita (e que continuam cobertos). */
function semCobertura(arvore: ArvoreDeDestinos, id: string, daRegra: ReadonlySet<string>): string[] {
  if (daRegra.has(id)) return [];
  return [id, ...arvore.filhasDe(id).flatMap((filha) => semCobertura(arvore, filha.id, daRegra))];
}

/**
 * Os nós que a regra cobria e deixa de cobrir com a mudança (P-49). `daRegra`: os ids que ela cita; a
 * regra num pai cobre as descendentes (D61 a), então mover tira do alcance sem ninguém mexer na regra.
 * Regra sem ids cobre tudo e nunca perde.
 */
export function alcancePerdido(daRegra: readonly string[], mudanca: MudancaDeLugar): string[] {
  const { id, antes, depois } = mudanca;
  const ids = new Set(daRegra);
  const cobre = (arvore: ArvoreDeDestinos): boolean => caminhoDe(arvore, id).some((no) => ids.has(no));
  if (!cobre(antes) || cobre(depois)) return [];
  return semCobertura(depois, id, ids);
}

/** O nó que muda de lugar e todas as descendentes, que vão junto com ele. */
export function nosQueMudam({ id, antes }: MudancaDeLugar): string[] {
  return semCobertura(antes, id, new Set());
}
