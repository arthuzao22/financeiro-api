import type { Tx } from '../../../infra/db/banco.js';

/** Uma linha de `notificacoes` (S2.8 lista e marca como lida; aqui só a gravação). */
export interface NovaNotificacao {
  readonly id: string;
  /** Null: notificação sem empresa (ex.: aviso à plataforma). */
  readonly organizacaoId: string | null;
  readonly usuarioId: string;
  readonly tipo: string;
  readonly titulo: string;
  readonly corpo: string | null;
  /** Só ids e textos curtos: nada de documento nem dado sensível. */
  readonly dados: Readonly<Record<string, string>>;
}

/** Procura uma notificação já gravada do tipo, pela chave `dados.<campo>` (contra repetição). */
export interface ChaveDeNotificacao {
  readonly tipo: string;
  readonly campo: string;
  readonly valor: string;
}

/**
 * `notificacoes`. A gravação é só do sistema (worker, via outbox): a política de INSERT aceita
 * apenas `app_sistema()`. `createMany` sem RETURNING, como no outbox e na auditoria.
 */
export class NotificacoesRepository {
  async criar(tx: Tx, notificacoes: readonly NovaNotificacao[]): Promise<number> {
    if (notificacoes.length === 0) return 0;
    const { count } = await tx.notificacao.createMany({
      data: notificacoes.map((notificacao) => ({ ...notificacao, dados: { ...notificacao.dados } })),
    });
    return count;
  }

  /**
   * Serializa, até o fim da transação, quem grava a mesma notificação (`pg_advisory_xact_lock`):
   * dois jobs do mesmo evento não passam juntos pelo `existe` + `criar`. A chave de 64 bits é o
   * `hashtextextended` de `tipo|campo|valor` (colisão só faz esperar, nunca grava errado).
   */
  async travar(tx: Tx, chave: ChaveDeNotificacao): Promise<void> {
    const texto = `notificacao|${chave.tipo}|${chave.campo}|${chave.valor}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${texto}, 0))`;
  }

  /** Já existe notificação do tipo com `dados.<campo> = valor` (a entrega do job é pelo menos uma vez). */
  async existe(tx: Tx, chave: ChaveDeNotificacao): Promise<boolean> {
    const quantas = await tx.notificacao.count({
      where: { tipo: chave.tipo, dados: { path: [chave.campo], equals: chave.valor } },
    });
    return quantas > 0;
  }
}
