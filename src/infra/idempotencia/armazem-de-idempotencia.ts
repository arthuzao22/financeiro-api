/** Uma requisição identificada pela chave do cliente (tabela `idempotencia`, 48 h). */
export interface PedidoIdempotente {
  readonly usuarioId: string;
  readonly chave: string;
  /**
   * Método, URL (com query) e empresa ativa, ex.: `POST /api/v1/titulos?x=1 org=<uuid>`. A empresa entra aqui
   * porque a chave é por usuário: quem troca de empresa e repete a chave recebe 409, nunca a
   * resposta guardada da outra empresa.
   */
  readonly metodoRota: string;
  /** sha256 do corpo JSON em forma canônica (chaves ordenadas em todos os níveis). */
  readonly hashCorpo: string;
}

export interface ResultadoIdempotente {
  readonly statusHttp: number;
  readonly resposta: unknown;
}

export type Reserva =
  | { readonly tipo: 'nova' }
  | ({ readonly tipo: 'repetida' } & ResultadoIdempotente)
  | { readonly tipo: 'em_andamento' }
  | { readonly tipo: 'conflito' };

/**
 * Onde as chaves ficam. O `IdempotenciaRepository` implementa com o Postgres.
 *
 * Resposta 5xx libera a chave: o cliente repete e a ação roda de novo. Por isso a idempotência
 * HTTP não basta para dinheiro: toda escrita financeira (baixa, transferência, geração de
 * parcelas...) precisa também de uma chave natural única no banco (docs/02 §7), que recusa a
 * segunda gravação mesmo que a primeira tenha respondido 5xx depois do COMMIT.
 */
export interface ArmazemDeIdempotencia {
  reservar(pedido: PedidoIdempotente): Promise<Reserva>;
  /** Guarda a resposta; resposta 5xx libera a chave para o cliente tentar de novo. */
  concluir(pedido: PedidoIdempotente, resultado: ResultadoIdempotente): Promise<void>;
}
