import { z } from 'zod';
import type { Tx } from '../db/banco.js';
import type { EventoDoOutbox } from './evento-do-outbox.js';

/** Lote curto: a transação que trava o lote dura o tempo das entregas. */
export const TAMANHO_DO_LOTE = 20;
/** Depois disso o evento para de ser tentado e fica para análise (`ultimo_erro`). */
export const MAXIMO_DE_TENTATIVAS = 10;

const Linha = z.object({
  id: z.bigint(),
  organizacao_id: z.string().nullable(),
  tipo: z.string(),
  agregado_tipo: z.string(),
  agregado_id: z.string(),
  payload: z.unknown(),
});

const LinhaDeTentativas = z.object({ tentativas: z.number().int() });

function comoEvento(linha: unknown): EventoDoOutbox {
  const dados = Linha.parse(linha);
  return {
    id: dados.id,
    organizacaoId: dados.organizacao_id,
    tipo: dados.tipo,
    agregadoTipo: dados.agregado_tipo,
    agregadoId: dados.agregado_id,
    payload: dados.payload,
  };
}

/**
 * Leitura e controle do outbox pelo worker. Só em contexto de sistema (`banco.comSistema`): o RLS
 * esconde o outbox de todo o resto. O UPDATE só toca `processado_em`, `tentativas` e `ultimo_erro`
 * (o GRANT de coluna recusa o resto).
 */
export class OutboxRepository {
  /** Pendentes em ordem de id; o lote fica travado até o COMMIT e outro worker pula essas linhas. */
  async reservarLote(tx: Tx): Promise<EventoDoOutbox[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      select id, organizacao_id, tipo, agregado_tipo, agregado_id, payload
        from eventos_outbox
       where processado_em is null and tentativas < ${MAXIMO_DE_TENTATIVAS}::int
       order by id
       limit ${TAMANHO_DO_LOTE}::int
         for update skip locked`;
    return linhas.map(comoEvento);
  }

  async marcarProcessados(tx: Tx, ids: readonly bigint[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.eventoOutbox.updateMany({ where: { id: { in: [...ids] } }, data: { processadoEm: new Date() } });
  }

  /** Tira da fila já na 1ª falha (`ErroPermanenteDoEvento`); `erro` já resumido, sem mensagem. */
  async desistir(tx: Tx, id: bigint, erro: string): Promise<void> {
    await tx.$executeRaw`
      update eventos_outbox
         set tentativas = ${MAXIMO_DE_TENTATIVAS}::int, ultimo_erro = ${erro}
       where id = ${id}`;
  }

  /** `erro` já resumido (nome e código, sem mensagem). Devolve se o evento chegou ao máximo. */
  async registrarFalha(tx: Tx, id: bigint, erro: string): Promise<{ desistido: boolean }> {
    const linhas = await tx.$queryRaw<unknown[]>`
      update eventos_outbox
         set tentativas = tentativas + 1, ultimo_erro = ${erro}
       where id = ${id}
   returning tentativas`;
    const tentativas = linhas.length === 0 ? 0 : LinhaDeTentativas.parse(linhas[0]).tentativas;
    return { desistido: tentativas >= MAXIMO_DE_TENTATIVAS };
  }
}
