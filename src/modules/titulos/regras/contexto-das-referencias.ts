import type { Tx } from '../../../infra/db/banco.js';

/** Referências do título que as regras conferem e travam (criação; a edição da S4.5 reusa). */
export interface ContextoDasReferencias {
  readonly tx: Tx;
  readonly organizacaoId: string;
  readonly pessoaId: string;
  /** Sem repetição. */
  readonly categoriaIds: readonly string[];
  /** Sem repetição; vazio quando nenhuma linha do rateio tem centro. */
  readonly centroIds: readonly string[];
  readonly contaPrevistaId: string | null;
}

/** Os ids pedidos que não vieram na leitura. */
export function ausentes(pedidos: readonly string[], lidos: readonly { readonly id: string }[]): string[] {
  const achados = new Set(lidos.map((lido) => lido.id));
  return pedidos.filter((id) => !achados.has(id));
}
