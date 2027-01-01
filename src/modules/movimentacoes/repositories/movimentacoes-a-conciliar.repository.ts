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

export interface LinhaNoLivro extends ContaDoLivro {
  /** A linha do extrato. */
  readonly linhaId: string;
}

export interface ImportacaoNoLivro extends ContaDoLivro {
  readonly importacaoId: string;
}

/** Lançamentos nascidos do extrato que perderam a linha e continuam valendo. */
export interface LancamentosSoltos {
  /** O total, mesmo que passe dos ids devolvidos. */
  readonly quantidade: number;
  readonly movimentacaoIds: readonly string[];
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

const Ids = z.array(z.object({ id: z.uuid() }));
const Soltas = z.array(z.object({ id: z.uuid(), quantidade: z.number().int() }));

/** Ids na resposta: bastam para a pessoa começar, e a recusa não cresce com a importação. */
const MAXIMO_DE_SOLTAS = 100;

const COM_SINAL = Prisma.sql`(CASE m.sentido WHEN 'entrada' THEN m.valor ELSE -m.valor END)`;

/**
 * Da conta, nestes dias e valores, conciliadas ou não. O ajuste de saldo não é sugerido, nem o estorno dele (D91):
 * nenhum dos dois passa no banco. `IS TRUE` impede o banco de trocar a busca em tabela de hash por um JOIN, que com
 * a estatística de antes de a conta encher relê a conta a cada alvo.
 */
function nosAlvos({ organizacaoId, contaId }: ContaDoLivro, alvos: readonly AlvoDaConciliacao[]): Prisma.Sql {
  const datas = alvos.map(({ data }) => data.paraTexto());
  const valores = alvos.map(({ valor }) => valor.paraDecimal());
  return Prisma.sql`
    m.organizacao_id = ${organizacaoId}::uuid AND m.conta_id = ${contaId}::uuid AND m.tipo <> 'ajuste_saldo'
    AND m.data_efetiva = ANY(${[...new Set(datas)]}::date[])
    AND ((m.data_efetiva, ${COM_SINAL}) IN (
      SELECT a.data, a.valor FROM unnest(${datas}::date[], ${valores}::numeric[]) AS a(data, valor))) IS TRUE
    AND (m.estorno_de_id IS NULL OR (
      SELECT o.tipo <> 'ajuste_saldo' AND o.organizacao_id = m.organizacao_id
        FROM movimentacoes o WHERE o.id = m.estorno_de_id))`;
}

/**
 * O `WITH` de `m`: as de `nosAlvos` sem conciliação ativa. As conciliadas saem numa busca só, pelos ids já lidos: uma
 * a uma, com a estatística de antes de a empresa entrar ou de a conta encher, o banco relê os itens dela a cada uma.
 */
const comAConciliar = (conta: ContaDoLivro, alvos: readonly AlvoDaConciliacao[]): Prisma.Sql => Prisma.sql`
  WITH achadas AS MATERIALIZED (SELECT * FROM movimentacoes m WHERE ${nosAlvos(conta, alvos)}),
  m AS MATERIALIZED (
    SELECT * FROM achadas
     WHERE id NOT IN (SELECT i.movimentacao_id FROM conciliacao_itens i
                       WHERE i.organizacao_id = ${conta.organizacaoId}::uuid
                         AND i.movimentacao_id = ANY(ARRAY(SELECT id FROM achadas)) AND i.ativo))`;

/**
 * As conciliações desfeitas da conta com alguma linha que atende `daLinha` (sobre o item `l`), cada uma uma vez,
 * mesmo com várias linhas. Não há índice das desfeitas nem dos itens inativos: percorre as conciliações da conta.
 * `LATERAL` com `OFFSET 0` obriga a busca de uma em uma pelo índice: com a estatística de antes de a conta encher,
 * o banco relia todos os itens da empresa.
 */
function desfeitasCom({ organizacaoId, contaId }: ContaDoLivro, daLinha: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    SELECT DISTINCT d.id
      FROM (SELECT c.id FROM conciliacoes c
             WHERE c.organizacao_id = ${organizacaoId}::uuid AND c.conta_id = ${contaId}::uuid
               AND c.status = 'desfeita' OFFSET 0) d
     CROSS JOIN LATERAL (SELECT 1 FROM conciliacao_itens l
                          WHERE l.organizacao_id = ${organizacaoId}::uuid AND l.conciliacao_id = d.id
                            AND ${daLinha} OFFSET 0) l`;
}

/**
 * Das movimentações dessas conciliações, as de origem `conciliacao`, não estornadas e fora de conciliação ativa,
 * cada uma uma vez. `OFFSET 0` e `IS TRUE` pelo mesmo motivo de `desfeitasCom`.
 */
function soltasDas({ organizacaoId, contaId }: ContaDoLivro, conciliacoes: Prisma.Sql): Prisma.Sql {
  const empresa = Prisma.sql`${organizacaoId}::uuid`;
  return Prisma.sql`
    SELECT m.id
      FROM (SELECT DISTINCT i.movimentacao_id AS id FROM unnest(ARRAY(${conciliacoes})) AS u(id)
             CROSS JOIN LATERAL (SELECT i.movimentacao_id FROM conciliacao_itens i
                                  WHERE i.organizacao_id = ${empresa} AND i.conciliacao_id = u.id
                                    AND i.movimentacao_id IS NOT NULL OFFSET 0) i) i
     CROSS JOIN LATERAL (SELECT m.id FROM movimentacoes m
                          WHERE m.organizacao_id = ${empresa} AND m.conta_id = ${contaId}::uuid
                            AND m.id = i.id AND m.origem = 'conciliacao' OFFSET 0) m
     WHERE (NOT EXISTS (SELECT 1 FROM movimentacoes e
                         WHERE e.organizacao_id = ${empresa} AND e.estorno_de_id = m.id)) IS TRUE
       AND (NOT EXISTS (SELECT 1 FROM conciliacao_itens a
                         WHERE a.organizacao_id = ${empresa} AND a.movimentacao_id = m.id AND a.ativo)) IS TRUE`;
}

/** O livro da conta que ainda pode ser de uma linha do extrato. */
export class MovimentacoesAConciliarRepository {
  async contar(tx: Tx, conta: ContaDoLivro, alvos: readonly AlvoDaConciliacao[]): Promise<QuantasNoAlvo[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      ${comAConciliar(conta, alvos)}
      SELECT m.data_efetiva::text AS data, ${COM_SINAL}::text AS valor, count(*)::int AS quantas
        FROM m
       GROUP BY m.data_efetiva, ${COM_SINAL}`;
    return Contadas.parse(linhas);
  }

  async dosAlvos(
    tx: Tx,
    conta: ContaDoLivro,
    alvos: readonly AlvoDaConciliacao[],
  ): Promise<MovimentacaoAConciliar[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      ${comAConciliar(conta, alvos)}
      SELECT m.id, m.data_efetiva::text AS "dataEfetiva", m.tipo, m.sentido, m.valor::text AS valor, m.descricao,
             EXISTS (SELECT 1 FROM movimentacoes o
                      WHERE o.organizacao_id = m.organizacao_id AND o.estorno_de_id = m.id) AS estornada,
             (SELECT jsonb_build_object('id', p.id, 'nome', p.nome, 'documento', p.documento) FROM pessoas p
               WHERE p.organizacao_id = m.organizacao_id AND p.id = m.pessoa_id) AS pessoa
        FROM m`;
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

  async estornadas(tx: Tx, organizacaoId: string, ids: readonly string[]): Promise<string[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT e.estorno_de_id AS id FROM movimentacoes e
       WHERE e.organizacao_id = ${organizacaoId}::uuid AND e.estorno_de_id IS NOT NULL
         AND e.estorno_de_id = ANY(${[...ids]}::uuid[])`;
    return Ids.parse(linhas).map(({ id }) => id);
  }

  /**
   * A que nasceu de uma linha do extrato, esteve com esta numa conciliação já desfeita, não foi estornada e está
   * livre; também a que nasceu de outra linha (D106).
   */
  async criadaPelaLinha(tx: Tx, { linhaId, ...conta }: LinhaNoLivro): Promise<string | null> {
    const comALinha = desfeitasCom(conta, Prisma.sql`l.extrato_linha_id = ${linhaId}::uuid`);
    const linhas = await tx.$queryRaw<unknown[]>`${soltasDas(conta, comALinha)} ORDER BY m.id LIMIT 1`;
    return Ids.parse(linhas)[0]?.id ?? null;
  }

  /**
   * O mesmo critério de `criadaPelaLinha`, para todas as linhas da importação de uma vez; cada movimentação conta
   * uma vez. Os ids das linhas são lidos uma vez só, para uma tabela de hash.
   */
  async soltasDaImportacao(
    tx: Tx,
    { importacaoId, ...conta }: ImportacaoNoLivro,
  ): Promise<LancamentosSoltos> {
    const comAlguma = desfeitasCom(
      conta,
      Prisma.sql`(l.extrato_linha_id IN (
        SELECT e.id FROM extrato_linhas e
         WHERE e.organizacao_id = ${conta.organizacaoId}::uuid AND e.importacao_id = ${importacaoId}::uuid)) IS TRUE`,
    );
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT s.id, count(*) OVER ()::int AS quantidade FROM (${soltasDas(conta, comAlguma)}) s
       ORDER BY s.id LIMIT ${MAXIMO_DE_SOLTAS}`;
    const soltas = Soltas.parse(linhas);
    return { quantidade: soltas[0]?.quantidade ?? 0, movimentacaoIds: soltas.map(({ id }) => id) };
  }
}
