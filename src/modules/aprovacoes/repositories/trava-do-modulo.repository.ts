import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';
import { convertendoTravaIndisponivel } from '../../../infra/sqlstate/trava-indisponivel.js';
import { ErroConflito } from '../../../shared/errors/index.js';

/**
 * Chave da trava do módulo de aprovações: `(hashtext(CHAVE), 0)`, uma só para todas as empresas.
 * Global porque tirar o módulo é raro e um plano atinge muitas empresas. Quem lança título pega a
 * compartilhada; quem tira o módulo (plataforma) pega a exclusiva, como primeiro comando.
 */
const TRAVA_DO_MODULO = 'modulo_aprovacoes';

/**
 * Quanto a exclusiva, e cada trava pedida com ela, espera. Enquanto isso, os lançamentos novos de todas
 * as empresas entram na fila atrás dela: por isso pouco.
 */
const ESPERA_MAXIMA = '2000ms';

const Limite = z.array(z.object({ valor: z.string() })).length(1);

/** A corrida entre lançar um título e tirar o módulo de aprovações da empresa. */
export class TravaDoModuloRepository {
  /** Até o fim da transação. Leia os módulos DEPOIS, em outro comando, para ver o que a espera trouxe. */
  async compartilhar(tx: Tx): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${TRAVA_DO_MODULO}), 0)`;
  }

  /**
   * Pega a exclusiva (até o fim da transação) e roda a `acao` com ela, antes de travar qualquer linha
   * (senão, impasse com quem lança). Quem a tem não trava título: a edição segura o título enquanto
   * espera a compartilhada. O limite vale para cada espera, da exclusiva e das travas da `acao`: a que
   * passa de 2 s → 409 `modulo_em_uso` (tentar de novo), para uma linha presa não parar todas as empresas.
   */
  async comExclusiva<T>(tx: Tx, acao: () => Promise<T>): Promise<T> {
    const [anterior] = Limite.parse(
      await tx.$queryRaw<unknown[]>`SELECT current_setting('lock_timeout') AS valor`,
    );
    await this.limitarEspera(tx, ESPERA_MAXIMA);
    const resultado = await convertendoTravaIndisponivel(
      async () => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DO_MODULO}), 0)`;
        return acao();
      },
      () => new ErroConflito('modulo_em_uso', { modulo: 'aprovacoes' }),
    );
    await this.limitarEspera(tx, anterior?.valor ?? '0');
    return resultado;
  }

  /** Só nesta transação (como `SET LOCAL`). */
  private async limitarEspera(tx: Tx, espera: string): Promise<void> {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${espera}, true)`;
  }
}
