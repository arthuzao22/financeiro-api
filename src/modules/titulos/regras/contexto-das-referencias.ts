import type { Tx } from '../../../infra/db/banco.js';

/**
 * Referências do título que as regras conferem e travam. Na criação, todas; na edição (D54 h), só
 * as que entram de novo (a pessoa final é sempre travada).
 */
export interface ContextoDasReferencias {
  readonly tx: Tx;
  readonly organizacaoId: string;
  readonly pessoaId: string;
  /** Recusar pessoa inativa: na criação sempre; na edição só se a pessoa foi trocada. */
  readonly conferirPessoaAtiva: boolean;
  /** Sem repetição (vazio na edição sem categoria nova). */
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
