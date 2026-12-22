import type { Tx } from '../../../infra/db/banco.js';

/**
 * Chave da trava do módulo de aprovações: `(hashtext(CHAVE), 0)`, uma só para todas as empresas.
 * Global porque tirar o módulo é raro e um plano atinge muitas empresas. Quem lança título pega a
 * compartilhada; quem tira o módulo (plataforma, S5.4c) pega a exclusiva, como primeiro comando.
 */
const TRAVA_DO_MODULO = 'modulo_aprovacoes';

/** A corrida entre lançar um título e tirar o módulo de aprovações da empresa. */
export class TravaDoModuloRepository {
  /** Até o fim da transação. Leia os módulos DEPOIS, em outro comando, para ver o que a espera trouxe. */
  async compartilhar(tx: Tx): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${TRAVA_DO_MODULO}), 0)`;
  }
}
