import { z } from 'zod';
import type { MovimentoDoDia } from '../../../domain/contas-financeiras/extrato-da-conta.js';
import {
  TIPOS_DE_CONTA_FINANCEIRA,
  type TipoDeContaFinanceira,
} from '../../../domain/contas-financeiras/tipo-de-conta-financeira.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Periodo } from '../../../domain/valores/periodo.js';
import type { Tx } from '../../../infra/db/banco.js';
import { CentavosComSinalSchema, CentavosSchema } from '../../../shared/sql/centavos.js';

export interface ContaNoPeriodo {
  readonly organizacaoId: string;
  readonly contaId: string;
  readonly periodo: Periodo;
}

export interface ContaDoExtrato {
  readonly id: string;
  readonly nome: string;
  readonly tipo: TipoDeContaFinanceira;
  readonly ativo: boolean;
  readonly dataSaldoInicial: DataDeNegocio;
  /** Na abertura do início pedido; se ele é antes do corte, o saldo inicial. */
  readonly saldoAnterior: Dinheiro;
}

const LinhaDaConta = z.object({
  id: z.uuid(),
  nome: z.string(),
  tipo: z.enum(TIPOS_DE_CONTA_FINANCEIRA),
  ativo: z.boolean(),
  data_saldo_inicial: z.string(),
  saldo_anterior: CentavosComSinalSchema,
});

const LinhaDoDia = z.object({
  data: z.string(),
  entradas: CentavosSchema,
  saidas: CentavosSchema,
  quantidade: z.number().int(),
});

/**
 * O extrato de uma conta, sempre em `comTenant` e pela empresa no `WHERE`, pelo índice
 * `movimentacoes_conta_ix`. O saldo sai do livro, não do `saldo_atual`, para uma divergência aparecer (D85
 * e). Leia os dois métodos no mesmo retrato (`retratoUnico`). As somas vêm em centavos: o bruto pode não
 * caber em `numeric(15,2)`.
 */
export class ExtratoRepository {
  /** `null` se a conta não é desta empresa. */
  async conta(tx: Tx, { organizacaoId, contaId, periodo }: ContaNoPeriodo): Promise<ContaDoExtrato | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT c.id, c.nome::text AS nome, c.tipo, c.ativo, c.data_saldo_inicial::text AS data_saldo_inicial,
             ((c.saldo_inicial + COALESCE(l.soma, 0)) * 100)::numeric(38, 0)::text AS saldo_anterior
        FROM contas_financeiras c
        LEFT JOIN LATERAL (
          SELECT sum(CASE m.sentido WHEN 'entrada' THEN m.valor ELSE -m.valor END) AS soma
            FROM movimentacoes m
           WHERE m.organizacao_id = c.organizacao_id AND m.conta_id = c.id
             AND m.data_efetiva >= c.data_saldo_inicial
             AND m.data_efetiva < ${periodo.inicio.paraTexto()}::date) l ON true
       WHERE c.organizacao_id = ${organizacaoId}::uuid AND c.id = ${contaId}::uuid`;
    const [linha] = z.array(LinhaDaConta).parse(linhas);
    if (linha === undefined) return null;
    const { data_saldo_inicial: corte, saldo_anterior: saldoAnterior, ...conta } = linha;
    return { ...conta, dataSaldoInicial: DataDeNegocio.deTexto(corte), saldoAnterior };
  }

  /** Só os dias com movimento, em ordem crescente. */
  async dias(tx: Tx, { organizacaoId, contaId, periodo }: ContaNoPeriodo): Promise<MovimentoDoDia[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT m.data_efetiva::text AS data, count(*)::int AS quantidade,
             (COALESCE(sum(m.valor) FILTER (WHERE m.sentido = 'entrada'), 0) * 100)::numeric(38, 0)::text
               AS entradas,
             (COALESCE(sum(m.valor) FILTER (WHERE m.sentido = 'saida'), 0) * 100)::numeric(38, 0)::text
               AS saidas
        FROM movimentacoes m
       WHERE m.organizacao_id = ${organizacaoId}::uuid AND m.conta_id = ${contaId}::uuid
         AND m.data_efetiva >= ${periodo.inicio.paraTexto()}::date
         AND m.data_efetiva <= ${periodo.fim.paraTexto()}::date
       GROUP BY m.data_efetiva
       ORDER BY m.data_efetiva`;
    return z
      .array(LinhaDoDia)
      .parse(linhas)
      .map(({ data, ...dia }) => ({ ...dia, data: DataDeNegocio.deTexto(data) }));
  }
}
