import type { OrigemRequisicao } from '../../shared/http/origem.js';
import type { Tx } from '../db/banco.js';
import type { RegistradorDeAuditoria, RegistroDeAuditoria } from '../transicoes/portas.js';
import { mascararRegistro } from './mascara-de-auditoria.js';

export type { DadoAuditado, RegistroDeAuditoria } from '../transicoes/portas.js';

/** O user-agent vem do cliente: sem teto, qualquer um enche a auditoria. */
const LIMITE_USER_AGENT = 512;

function colunasDaOrigem(origem: OrigemRequisicao | null): OrigemRequisicao {
  if (origem === null) return { ip: null, userAgent: null, requestId: null };
  return { ...origem, userAgent: origem.userAgent?.slice(0, LIMITE_USER_AGENT) ?? null };
}

/**
 * Grava em `auditoria_logs` (só inserção: o banco recusa UPDATE, DELETE e TRUNCATE), sempre na
 * mesma transação da ação auditada: se a ação desfizer, o registro também desfaz. Campos
 * sensíveis de `antes`/`depois` saem mascarados (`mascararRegistro`).
 *
 * `createMany`, e não `create`: o `create` do Prisma faz INSERT ... RETURNING, e o RLS aplica a
 * política de SELECT ao RETURNING (a gravação sem empresa, como login, seria recusada). A política
 * de INSERT só aceita a empresa do contexto (ou nenhuma) e o usuário do contexto (ou nenhum).
 */
export class Auditor implements RegistradorDeAuditoria<Tx> {
  async registrar(tx: Tx, registro: RegistroDeAuditoria): Promise<void> {
    const { origem, antes, depois, ...dados } = registro;
    await tx.auditoriaLog.createMany({
      data: [
        {
          ...dados,
          ...(antes === undefined ? {} : { antes: mascararRegistro(antes) }),
          ...(depois === undefined ? {} : { depois: mascararRegistro(depois) }),
          ...colunasDaOrigem(origem),
        },
      ],
    });
  }
}
