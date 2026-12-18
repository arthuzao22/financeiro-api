import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

const LinhasDoFuso = z.array(z.object({ fuso: z.string() }));

/**
 * Fuso (IANA) da empresa, para o "hoje" das regras com data de negócio (data de corte da conta,
 * linha digitável e vencidas do título). Roda na transação de quem chama (`comTenant`).
 */
export class FusoDaEmpresaRepository {
  async ler(tx: Tx, organizacaoId: string): Promise<string> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT fuso FROM organizacoes WHERE id = ${organizacaoId}::uuid`;
    const [linha] = LinhasDoFuso.parse(linhas);
    if (linha === undefined) throw new Error('Empresa do contexto sem linha em organizacoes.');
    return linha.fuso;
  }
}
