export interface RespostaSucesso<T> {
  readonly dados: T;
  readonly meta?: { readonly proximoCursor: string | null };
}

export interface RespostaErro {
  readonly erro: {
    readonly codigo: string;
    readonly mensagem: string;
    readonly detalhes: Readonly<Record<string, unknown>>;
    readonly requestId: string;
  };
}

/** Formato único de resposta: `{ dados, meta? }` no sucesso e `{ erro }` na falha (Documentação Técnica, seção 13). */
export class Resposta {
  static ok<T>(dados: T): RespostaSucesso<T> {
    return { dados };
  }

  /** Recurso criado: o controller responde com `StatusHttp.CRIADO` (201). */
  static criado<T>(dados: T): RespostaSucesso<T> {
    return { dados };
  }

  /** Listagem paginada por cursor: `meta.proximoCursor` é null na última página. */
  static lista<T>(dados: readonly T[], proximoCursor: string | null): RespostaSucesso<readonly T[]> {
    return { dados, meta: { proximoCursor } };
  }

  /** Um recurso com uma lista dentro que pagina: `meta.proximoCursor` é o da lista. */
  static comPagina<T>(dados: T, proximoCursor: string | null): RespostaSucesso<T> {
    return { dados, meta: { proximoCursor } };
  }

  static erro(codigo: string, mensagem: string, contexto: ContextoErro): RespostaErro {
    return { erro: { codigo, mensagem, detalhes: contexto.detalhes, requestId: contexto.requestId } };
  }
}

export interface ContextoErro {
  readonly detalhes: Readonly<Record<string, unknown>>;
  readonly requestId: string;
}
