import { Auditor } from '../infra/auditoria/auditor.js';
import { SemAuditoria } from '../infra/auditoria/sem-auditoria.js';
import { OutboxPublisher } from '../infra/outbox/outbox-publisher.js';
import { EstadoRepository } from '../infra/transicoes/estado.repository.js';
import { ExecutorDeTransicao } from '../infra/transicoes/executor-de-transicao.js';
import { ExecutorSemAuditoria } from '../infra/transicoes/executor-sem-auditoria.js';
import { TABELAS_COM_ESTADO } from '../infra/transicoes/tabelas-com-estado.js';

/**
 * O único caminho para mudar status em produção (S4.5 é o primeiro uso): lista fechada das tabelas
 * com estado, auditoria e outbox na transação de quem chama.
 */
export function montarExecutorDeTransicao(): ExecutorDeTransicao {
  return new ExecutorDeTransicao(
    new EstadoRepository(TABELAS_COM_ESTADO),
    new Auditor(),
    new OutboxPublisher(),
  );
}

/**
 * Só para ação do sistema que não se audita: hoje, concluir, falhar e expirar a importação de extrato. O evento
 * do outbox sai do mesmo jeito.
 */
export function montarExecutorSemAuditoria(): ExecutorSemAuditoria {
  const estados = new EstadoRepository(TABELAS_COM_ESTADO);
  return new ExecutorSemAuditoria(
    new ExecutorDeTransicao(estados, new SemAuditoria(), new OutboxPublisher()),
  );
}
