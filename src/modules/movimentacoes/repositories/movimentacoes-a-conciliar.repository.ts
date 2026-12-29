import { z } from 'zod';
import {
  SENTIDOS,
  TIPOS_DE_MOVIMENTACAO,
  type Sentido,
  type TipoDeMovimentacao,
} from '../../../domain/baixas/movimentacao.js';
import type { AlvoDaConciliacao } from '../../../domain/conciliacao/alvo-da-conciliacao.js';
import type { QuantasNoAlvo } from '../../../domain/conciliacao/contagem-por-alvo.js';
import type { ItemAConciliar } from '../../../domain/conciliacao/lado-da-conciliacao.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';

export interface ContaDoLivro {
  readonly organizacaoId: string;
  readonly contaId: string;
}

/** O documento serve só para comparar com a descrição do extrato: não sai na resposta. */
export interface PessoaDaMovimentacao {
  readonly id: string;
  readonly nome: string;
  readonly documento: string | null;
}

export interface MovimentacaoAConciliar {
  readonly id: string;
  readonly dataEfetiva: DataDeNegocio;
  readonly tipo: TipoDeMovimentacao;
  readonly sentido: Sentido;
  readonly valor: Dinheiro;
  readonly descricao: string;
  readonly estornada: boolean;
  readonly pessoa: PessoaDaMovimentacao | null;
}

const Contadas = z.array(
  z.object({
    data: z.string().transform((texto) => DataDeNegocio.deTexto(texto)),
    valor: z.string().transform((texto) => Dinheiro.deTextoComSinal(texto)),
    quantas: z.number().int(),
  }),
);
const Lidas = z.array(
  z.object({
    id: z.uuid(),
    dataEfetiva: z.string().transform((texto) => DataDeNegocio.deTexto(texto)),
    tipo: z.enum(TIPOS_DE_MOVIMENTACAO),
    sentido: z.enum(SENTIDOS),
    valor: z.string().transform((texto) => Dinheiro.deTexto(texto)),
    descricao: z.string(),
    estornada: z.boolean(),
    pessoa: z.object({ id: z.uuid(), nome: z.string(), documento: z.string().nullable() }).nullable(),
  }),
);

const Escolhidas = z.array(
  z.object({
    id: z.uuid(),
    valor: z.string().transform((texto) => Dinheiro.deTextoComSinal(texto)),
    conciliado: z.boolean(),
  }),
);

const COM_SINAL = Prisma.sql`(CASE m.sentido WHEN 'entrada' THEN m.valor ELSE -m.valor END)`;

/**
 * Da conta, nestes dias e valores, sem conciliação ativa. O ajuste de saldo não é sugerido, nem o
 * estorno dele (D91): nenhum dos dois passa no banco. `IS TRUE` impede o banco de trocar a busca em tabela de
 * hash por um JOIN, que com a estatística de antes de a conta encher relê a conta a cada alvo.
 */
function aConciliar(
  { organizacaoId, contaId }: ContaDoLivro,
  alvos: readonly AlvoDaConciliacao[],
): Prisma.Sql {
  const datas = alvos.map(({ data }) => data.paraTexto());
  const valores = alvos.map(({ valor }) => valor.paraDecimal());
  return Prisma.sql`
    m.organizacao_id = ${organizacaoId}::uuid AND m.conta_id = ${contaId}::uuid AND m.tipo <> 'ajuste_saldo'
    AND m.data_efetiva = ANY(${[...new Set(datas)]}::date[])
    AND ((m.data_efetiva, ${COM_SINAL}) IN (
      SELECT a.data, a.valor FROM unnest(${datas}::date[], ${valores}::numeric[]) AS a(data, valor))) IS TRUE
    AND (m.estorno_de_id IS NULL OR (
      SELECT o.tipo <> 'ajuste_saldo' AND o.organizacao_id = m.organizacao_id
        FROM movimentacoes o WHERE o.id = m.estorno_de_id))
    AND NOT EXISTS (SELECT 1 FROM conciliacao_itens i
                     WHERE i.organizacao_id = m.organizacao_id AND i.movimentacao_id = m.id AND i.ativo)`;
}

/** O livro da conta que ainda pode ser de uma linha do extrato. */
export class MovimentacoesAConciliarRepository {
  async contar(tx: Tx, conta: ContaDoLivro, alvos: readonly AlvoDaConciliacao[]): Promise<QuantasNoAlvo[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT m.data_efetiva::text AS data, ${COM_SINAL}::text AS valor, count(*)::int AS quantas
        FROM movimentacoes m
       WHERE ${aConciliar(conta, alvos)}
       GROUP BY m.data_efetiva, ${COM_SINAL}`;
    return Contadas.parse(linhas);
  }

  async dosAlvos(
    tx: Tx,
    conta: ContaDoLivro,
    alvos: readonly AlvoDaConciliacao[],
  ): Promise<MovimentacaoAConciliar[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT m.id, m.data_efetiva::text AS "dataEfetiva", m.tipo, m.sentido, m.valor::text AS valor, m.descricao,
             EXISTS (SELECT 1 FROM movimentacoes o
                      WHERE o.organizacao_id = m.organizacao_id AND o.estorno_de_id = m.id) AS estornada,
             (SELECT jsonb_build_object('id', p.id, 'nome', p.nome, 'documento', p.documento) FROM pessoas p
               WHERE p.organizacao_id = m.organizacao_id AND p.id = m.pessoa_id) AS pessoa
        FROM movimentacoes m
       WHERE ${aConciliar(conta, alvos)}`;
    return Lidas.parse(linhas);
  }

  /**
   * As que a pessoa escolheu, de qualquer tipo, também estornada, estorno e ajuste (D83 k, D91), já conciliadas
   * ou não. A que falta, ou é de outra empresa ou de outra conta, não vem. As conciliadas são lidas de uma vez,
   * como em `LinhasPendentesRepository.escolhidas`.
   */
  async escolhidas(
    tx: Tx,
    { organizacaoId, contaId }: ContaDoLivro,
    ids: readonly string[],
  ): Promise<ItemAConciliar[]> {
    const pedidas = Prisma.sql`${[...ids]}::uuid[]`;
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT m.id, ${COM_SINAL}::text AS valor,
             m.id IN (SELECT i.movimentacao_id FROM conciliacao_itens i
                       WHERE i.organizacao_id = ${organizacaoId}::uuid AND i.movimentacao_id = ANY(${pedidas})
                         AND i.ativo) AS conciliado
        FROM movimentacoes m
       WHERE m.organizacao_id = ${organizacaoId}::uuid AND m.conta_id = ${contaId}::uuid
         AND m.id = ANY(${pedidas})`;
    return Escolhidas.parse(linhas);
  }
}
