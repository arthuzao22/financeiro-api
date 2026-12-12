import pg from 'pg';

const TEMPO_LIMITE_MS = 3_000;

/**
 * Conexão mínima com o Postgres para o health check. Provisória: na S0.4 a classe `Banco`
 * (Prisma com adapter pg) assume o `verificarConexao()` e esta classe sai.
 */
export class ConexaoPostgres {
  private readonly pool: pg.Pool;

  constructor(url: string) {
    this.pool = new pg.Pool({
      connectionString: url,
      max: 1,
      connectionTimeoutMillis: TEMPO_LIMITE_MS,
      query_timeout: TEMPO_LIMITE_MS,
    });
  }

  /** Banco fora ou lento responde `false`: quem decide o status HTTP é o health check. */
  async verificarConexao(): Promise<boolean> {
    try {
      const resultado = await this.pool.query('select 1 as ok');
      return resultado.rowCount === 1;
    } catch {
      return false;
    }
  }

  async encerrar(): Promise<void> {
    await this.pool.end();
  }
}
