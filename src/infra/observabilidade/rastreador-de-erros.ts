export type ContextoDoErro = Readonly<Record<string, string | number | boolean | null>>;

/**
 * Para onde vão erros inesperados e alertas operacionais. Sem `SENTRY_DSN`, o `LogRastreador`
 * (log estruturado com `alerta: true`); com ele, o `SentryRastreador`, que também registra no log.
 * O contexto leva só ids e códigos: nada de dado pessoal ou financeiro.
 */
export interface RastreadorDeErros {
  /** Erro inesperado (500 da API, falha de job). */
  capturar(erro: unknown, contexto: ContextoDoErro): void;
  /** Situação que pede ação humana mesmo sem exceção (outbox travado, evento desistido). */
  alertar(mensagem: string, contexto: ContextoDoErro): void;
  /** Esvazia o que estiver na fila antes de o processo sair. */
  encerrar(): Promise<void>;
}
