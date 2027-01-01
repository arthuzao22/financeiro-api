import { z } from 'zod';
import {
  ORIGENS_DA_MOVIMENTACAO,
  SENTIDOS,
  TIPOS_DE_MOVIMENTACAO,
  type OrigemDaMovimentacao,
  type Sentido,
  type TipoDeMovimentacao,
} from '../../../domain/baixas/movimentacao.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { literalDoLike } from '../../../shared/sql/literal-do-like.js';
import type { FiltrosDasMovimentacoes } from '../validators/listar-movimentacoes.validator.js';

/** Posição no livro: data efetiva e id da última linha da página anterior. */
export interface PosicaoNoLivro {
  readonly data: string;
  readonly id: string;
}

export interface ConsultaDoLivro {
  readonly organizacaoId: string;
  readonly filtros: FiltrosDasMovimentacoes;
  /** Só entre estas; sem ela, o livro todo. */
  readonly ids?: readonly string[] | undefined;
  readonly apos: PosicaoNoLivro | null;
  /** Lê um a mais para saber se há próxima página. */
  readonly quantos: number;
}

export interface Nomeado {
  readonly id: string;
  readonly nome: string;
}

export interface TituloDaMovimentacao {
  readonly id: string;
  readonly descricao: string;
  readonly documentoNumero: string | null;
}

/**
 * Uma linha do livro com o que o painel mostra dela. No estorno, títulos e categoria são os da original, e
 * a pessoa é a que ele guardou, igual à dela.
 */
export interface MovimentacaoNaLista {
  readonly id: string;
  readonly conta: Nomeado;
  readonly dataEfetiva: DataDeNegocio;
  readonly lancadaEm: Date;
  readonly tipo: TipoDeMovimentacao;
  readonly sentido: Sentido;
  readonly valor: Dinheiro;
  readonly descricao: string;
  readonly origem: OrigemDaMovimentacao;
  /** O estorno desta, ou `null`. */
  readonly estornoId: string | null;
  /** A original, só no estorno. */
  readonly estornoDeId: string | null;
  readonly parId: string | null;
  /** A da outra perna, só na transferência e no estorno dela. */
  readonly outraConta: Nomeado | null;
  /** A outra perna no livro, quando há `outraConta`. Interno: não sai na resposta. */
  readonly outraPernaId: string | null;
  /** A da época da baixa, com o nome do cadastro atual (D87). */
  readonly pessoa: Nomeado | null;
  readonly titulos: readonly TituloDaMovimentacao[];
  readonly categoria: Nomeado | null;
}

const NomeadoSchema = z.object({ id: z.uuid(), nome: z.string() });

const LinhaDaLista = z.object({
  id: z.uuid(),
  conta: NomeadoSchema,
  data_efetiva: z.string(),
  lancada_em: z.date(),
  tipo: z.enum(TIPOS_DE_MOVIMENTACAO),
  sentido: z.enum(SENTIDOS),
  valor: z.string(),
  descricao: z.string(),
  origem: z.enum(ORIGENS_DA_MOVIMENTACAO),
  estorno_id: z.uuid().nullable(),
  estorno_de_id: z.uuid().nullable(),
  par_id: z.uuid().nullable(),
  outra_conta: NomeadoSchema.nullable(),
  outra_perna_id: z.uuid().nullable(),
  pessoa: NomeadoSchema.nullable(),
  titulos: z.array(z.object({ id: z.uuid(), descricao: z.string(), documentoNumero: z.string().nullable() })),
  categoria: NomeadoSchema.nullable(),
});

function movimentacaoDe(linha: z.infer<typeof LinhaDaLista>): MovimentacaoNaLista {
  return {
    id: linha.id,
    conta: linha.conta,
    dataEfetiva: DataDeNegocio.deTexto(linha.data_efetiva),
    lancadaEm: linha.lancada_em,
    tipo: linha.tipo,
    sentido: linha.sentido,
    valor: Dinheiro.deTexto(linha.valor),
    descricao: linha.descricao,
    origem: linha.origem,
    estornoId: linha.estorno_id,
    estornoDeId: linha.estorno_de_id,
    parId: linha.par_id,
    outraConta: linha.outra_conta,
    outraPernaId: linha.outra_perna_id,
    pessoa: linha.pessoa,
    titulos: linha.titulos,
    categoria: linha.categoria,
  };
}

function opcional(valor: string | undefined, fragmento: (valor: string) => Prisma.Sql): Prisma.Sql {
  return valor === undefined ? Prisma.empty : fragmento(valor);
}

function filtrosDoLivro(f: FiltrosDasMovimentacoes): Prisma.Sql {
  return Prisma.sql`
    ${opcional(f.contaId, (id) => Prisma.sql`AND m.conta_id = ${id}::uuid`)}
    ${opcional(f.inicio, (data) => Prisma.sql`AND m.data_efetiva >= ${data}::date`)}
    ${opcional(f.fim, (data) => Prisma.sql`AND m.data_efetiva <= ${data}::date`)}
    ${opcional(f.tipo, (tipo) => Prisma.sql`AND m.tipo = ${tipo}`)}
    ${opcional(f.sentido, (sentido) => Prisma.sql`AND m.sentido = ${sentido}`)}
    ${opcional(f.origem, (origem) => Prisma.sql`AND m.origem = ${origem}`)}
    ${opcional(f.busca, (texto) => Prisma.sql`AND m.descricao ILIKE ${literalDoLike(texto)}`)}`;
}

function entre(ids: readonly string[] | undefined): Prisma.Sql {
  return ids === undefined ? Prisma.empty : Prisma.sql`AND m.id = ANY(${[...ids]}::uuid[])`;
}

function aposA(apos: PosicaoNoLivro | null): Prisma.Sql {
  if (apos === null) return Prisma.empty;
  return Prisma.sql`AND (m.data_efetiva, m.id) < (${apos.data}::date, ${apos.id}::uuid)`;
}

/** As condições da consulta sobre `movimentacoes m`, sem o limite. */
export const recorteDoLivro = ({ organizacaoId, filtros, ids, apos }: ConsultaDoLivro): Prisma.Sql =>
  Prisma.sql`m.organizacao_id = ${organizacaoId}::uuid ${filtrosDoLivro(filtros)} ${entre(ids)} ${aposA(apos)}`;

export const ordemDaPagina = ({ quantos }: ConsultaDoLivro): Prisma.Sql => Prisma.sql`
  ORDER BY m.data_efetiva DESC, m.id DESC LIMIT ${quantos}`;

/**
 * Só as linhas da página. `original_id`: a própria ou, no estorno, a que ele desfaz. O `COALESCE` fica aqui:
 * dentro do `LATERAL`, com o RLS, ele não usa o índice e cada linha relê as alocações da empresa.
 */
const paginaDoLivro = (consulta: ConsultaDoLivro): Prisma.Sql => Prisma.sql`
  SELECT m.id, m.organizacao_id, m.conta_id, m.data_efetiva, m.created_at, m.tipo, m.sentido, m.valor,
         m.descricao, m.origem, m.pessoa_id, m.estorno_de_id, m.par_id,
         COALESCE(m.estorno_de_id, m.id) AS original_id
    FROM movimentacoes m
   WHERE ${recorteDoLivro(consulta)} ${ordemDaPagina(consulta)}`;

/** A outra perna e a conta dela, pelo `movimentacoes_par_uk`. */
const OUTRA_CONTA = Prisma.sql`
  SELECT jsonb_build_object('id', oc.id, 'nome', oc.nome) AS outra_conta, o.id AS outra_perna_id
    FROM movimentacoes o
    JOIN contas_financeiras oc ON oc.organizacao_id = o.organizacao_id AND oc.id = o.conta_id
   WHERE o.organizacao_id = pg.organizacao_id AND o.par_id = pg.par_id AND o.id <> pg.id`;

/**
 * Os títulos que a baixa pagou, cada um uma vez. Parcela e título só pela chave: com a empresa também no índice
 * e a estatística velha, o banco espera 1 linha por empresa e relê todas as parcelas dela a cada linha da página.
 * O `IS TRUE` confere a empresa sem oferecê-la ao índice.
 */
const TITULOS_PAGOS = Prisma.sql`
  SELECT jsonb_agg(jsonb_build_object('id', t.id, 'descricao', t.descricao,
                                      'documentoNumero', t.documento_numero) ORDER BY t.id) AS titulos
    FROM (SELECT DISTINCT pa.titulo_id
            FROM movimentacao_alocacoes a
            JOIN parcelas pa ON pa.id = a.parcela_id AND (pa.organizacao_id = a.organizacao_id) IS TRUE
           WHERE a.organizacao_id = pg.organizacao_id AND a.movimentacao_id = pg.original_id) pagos
    JOIN titulos t ON t.id = pagos.titulo_id AND (t.organizacao_id = pg.organizacao_id) IS TRUE`;

/** A categoria da avulsa. A dos encargos de uma baixa não aparece: não é a da movimentação. */
const CATEGORIA_DA_AVULSA = Prisma.sql`
  SELECT jsonb_build_object('id', g.id, 'nome', g.nome) AS categoria
    FROM movimentacao_classificacoes mc
    JOIN categorias g ON g.organizacao_id = mc.organizacao_id AND g.id = mc.categoria_id
   WHERE mc.organizacao_id = pg.organizacao_id AND mc.movimentacao_id = pg.original_id
     AND mc.componente = 'valor'
   LIMIT 1`;

/**
 * O livro para consulta (D85), sempre em `comTenant` e pela empresa no `WHERE`, da data mais nova para a
 * mais antiga. Pagina primeiro e só depois busca conta, pessoa, estorno, outra perna, títulos e categoria
 * das linhas da página, na mesma consulta. Da pessoa, só id e nome: documento, Pix e banco não saem daqui
 * (D85 l). É projeção, como `baixasDoTitulo`: nenhuma regra de título ou de pessoa é
 * decidida aqui.
 */
export class ListagemDeMovimentacoesRepository {
  async listar(tx: Tx, consulta: ConsultaDoLivro): Promise<MovimentacaoNaLista[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      WITH pagina AS (${paginaDoLivro(consulta)})
      SELECT pg.id, jsonb_build_object('id', c.id, 'nome', c.nome) AS conta,
             pg.data_efetiva::text AS data_efetiva, pg.created_at AS lancada_em, pg.tipo, pg.sentido,
             pg.valor::text AS valor, pg.descricao, pg.origem, e.id AS estorno_id,
             pg.estorno_de_id, pg.par_id, oc.outra_conta, oc.outra_perna_id,
             CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('id', p.id, 'nome', p.nome) END AS pessoa,
             COALESCE(tp.titulos, '[]'::jsonb) AS titulos, ca.categoria
        FROM pagina pg
        JOIN contas_financeiras c ON c.organizacao_id = pg.organizacao_id AND c.id = pg.conta_id
        LEFT JOIN pessoas p ON p.organizacao_id = pg.organizacao_id AND p.id = pg.pessoa_id
        LEFT JOIN movimentacoes e ON e.organizacao_id = pg.organizacao_id AND e.estorno_de_id = pg.id
        LEFT JOIN LATERAL (${OUTRA_CONTA}) oc ON true
        LEFT JOIN LATERAL (${TITULOS_PAGOS}) tp ON true
        LEFT JOIN LATERAL (${CATEGORIA_DA_AVULSA}) ca ON true
       ORDER BY pg.data_efetiva DESC, pg.id DESC`;
    return z.array(LinhaDaLista).parse(linhas).map(movimentacaoDe);
  }
}
