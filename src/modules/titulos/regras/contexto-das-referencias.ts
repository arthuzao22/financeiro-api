import type { DestinoDoRateio } from '../../../domain/titulos/rateio.js';
import type { Tx } from '../../../infra/db/banco.js';

/** A conta prevista a conferir (D52 f; sozinha no agendamento da parcela, D55 d). */
export interface ContextoDaConta {
  readonly tx: Tx;
  readonly organizacaoId: string;
  /** `null` = nada a conferir. */
  readonly contaPrevistaId: string | null;
}

/**
 * Referências do título que as regras conferem e travam. Na criação, todas; na edição (D54 h), só
 * as que entram de novo (a pessoa final é sempre travada).
 */
export interface ContextoDasReferencias extends ContextoDaConta {
  readonly pessoaId: string;
  /** Recusar pessoa inativa: na criação sempre; na edição só se a pessoa foi trocada. */
  readonly conferirPessoaAtiva: boolean;
  /** Sem repetição (vazio na edição sem categoria nova). */
  readonly categoriaIds: readonly string[];
  /** Sem repetição; vazio quando nenhuma linha do rateio tem centro. */
  readonly centroIds: readonly string[];
}

/** O que se cria para uma pessoa: o título (D52) ou a recorrência que o gera (D117 c). */
export interface ReferenciasDaCriacao {
  readonly organizacaoId: string;
  readonly pessoaId: string;
  readonly rateio: readonly DestinoDoRateio[];
  readonly contaPrevistaId: string | null;
}

const semRepetir = (ids: readonly (string | null)[]): string[] =>
  [...new Set(ids)].filter((id): id is string => id !== null);

/** Na criação, todas as referências são conferidas. */
export function contextoDaCriacao(
  tx: Tx,
  { rateio, ...referencias }: ReferenciasDaCriacao,
): ContextoDasReferencias {
  return {
    ...referencias,
    tx,
    conferirPessoaAtiva: true,
    categoriaIds: semRepetir(rateio.map((linha) => linha.categoriaId)),
    centroIds: semRepetir(rateio.map((linha) => linha.centroDeCustoId)),
  };
}

/** Os ids pedidos que não vieram na leitura. */
export function ausentes(pedidos: readonly string[], lidos: readonly { readonly id: string }[]): string[] {
  const achados = new Set(lidos.map((lido) => lido.id));
  return pedidos.filter((id) => !achados.has(id));
}
