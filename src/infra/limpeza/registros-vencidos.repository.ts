import type { Tx } from '../db/banco.js';

/** Linhas por lote: um lote menor que isso quer dizer que a tabela ficou em dia. */
export const TAMANHO_DO_LOTE = 5000;
/** O evento processado fica um mês para investigação; o desistido (nunca processado) fica. */
const DIAS_DE_OUTBOX_PROCESSADO = 30;

/**
 * Apaga, um lote por chamada, registros técnicos vencidos (só em `banco.comSistema`). Cada método
 * devolve quantas linhas apagou (0 quando a tabela está em dia). `id = any(array(select ... limit))`
 * em vez de `in (select ...)`: no ZGo o planejador transformava o IN num hash semi join com seq scan.
 * Tabelas novas com expiração (sessões, tokens de senha: S1) entram aqui.
 */
export class RegistrosVencidosRepository {
  /** O RLS só deixa o sistema apagar evento processado. */
  async eventosDoOutbox(tx: Tx, agora: Date): Promise<number> {
    return tx.$executeRaw`
      delete from eventos_outbox
       where id = any(array(
         select id from eventos_outbox
          where processado_em is not null
            and processado_em < ${agora}::timestamptz - make_interval(days => ${DIAS_DE_OUTBOX_PROCESSADO}::int)
          order by processado_em
          limit ${TAMANHO_DO_LOTE}::int))`;
  }

  /**
   * PK composta (usuario_id, chave): o lote vai pelo `ctid` (Tid Scan). O ctid só vale dentro do
   * comando, e aqui a seleção e o delete são o mesmo comando.
   */
  async idempotencia(tx: Tx, agora: Date): Promise<number> {
    return tx.$executeRaw`
      delete from idempotencia
       where ctid = any(array(
         select ctid from idempotencia
          where expira_em < ${agora}::timestamptz
          order by expira_em
          limit ${TAMANHO_DO_LOTE}::int))`;
  }
}
