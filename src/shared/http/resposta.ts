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

/** Formato único de resposta da API (Documentação Técnica, seção 10). */
export class Resposta {
  static ok<T>(dados: T): RespostaSucesso<T> {
    return { dados };
  }

  static lista<T>(dados: readonly T[], proximoCursor: string | null): RespostaSucesso<readonly T[]> {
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
