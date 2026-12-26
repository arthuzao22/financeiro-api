import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

/** Uma conta em que `saldo_atual` não é o saldo inicial mais o livro. */
export interface ContaDivergente {
  readonly contaId: string;
  /** `saldo_atual` menos o esperado. Só identifica a divergência: não vai a aviso nem log. */
  readonly diferenca: string;
}

const LinhasDeEmpresa = z.array(z.object({ organizacao_id: z.uuid() }));
const LinhasDivergentes = z.array(z.object({ id: z.uuid(), diferenca: z.string().regex(/^-?\d+\.\d{2}$/) }));

/** Leituras do job `saldos.conferir` (S6.10), em `comSistema`: o RLS não separa as empresas aqui. */
export class ConferenciaDeSaldosRepository {
  /** A única consulta entre empresas: só os ids das que têm conta, em qualquer situação (D86 e). */
  async empresasComConta(tx: Tx): Promise<string[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT DISTINCT organizacao_id FROM contas_financeiras ORDER BY organizacao_id`;
    return LinhasDeEmpresa.parse(linhas).map((linha) => linha.organizacao_id);
  }

  /**
   * Ativas e inativas, por id. O saldo e a soma ficam num comando só: o gatilho grava a linha e o saldo na
   * mesma transação, e um comando vê os dois ou nenhum. Em dois, uma baixa entre eles pareceria divergência.
   */
  async divergentes(tx: Tx, organizacaoId: string): Promise<ContaDivergente[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT c.id, (c.saldo_atual - c.saldo_inicial - COALESCE(l.soma, 0))::text AS diferenca
        FROM contas_financeiras c
        LEFT JOIN LATERAL (
          SELECT sum(CASE m.sentido WHEN 'entrada' THEN m.valor ELSE -m.valor END) AS soma
            FROM movimentacoes m
           WHERE m.organizacao_id = c.organizacao_id AND m.conta_id = c.id
             AND m.data_efetiva >= c.data_saldo_inicial) l ON true
       WHERE c.organizacao_id = ${organizacaoId}::uuid
         AND c.saldo_atual <> c.saldo_inicial + COALESCE(l.soma, 0)
       ORDER BY c.id`;
    return LinhasDivergentes.parse(linhas).map(({ id, diferenca }) => ({ contaId: id, diferenca }));
  }
}
