import type { Tx } from '../../../infra/db/banco.js';

/** O que vale para as consultas até o fim da transação; a conexão volta como estava. */
export class AjusteDasConsultasRepository {
  /**
   * Sem JIT: a consulta das parcelas, com 100 dias e valores diferentes, gasta 0,6 s compilando para 0,16 s de
   * trabalho, e com o processador ocupado muito mais. Com prazo no próprio banco: o da transação só é visto
   * entre duas consultas, e a que passou dele seguiria rodando.
   */
  async preparar(tx: Tx, prazoMs: number): Promise<void> {
    await tx.$executeRaw`
      SELECT set_config('jit', 'off', true), set_config('statement_timeout', ${String(prazoMs)}, true)`;
  }
}
