import { z } from 'zod';
import type { SituacaoDaLinha } from '../../../domain/conciliacao/acoes-da-linha.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { consultarPorConjunto } from '../../../infra/db/consulta-por-conjunto.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { ContaDoExtratoGravado } from './extrato-linhas.repository.js';
import { aposA, type PosicaoNoExtrato } from './linhas-pendentes.repository.js';

export interface FiltrosDoExtrato {
  /** Sem ela, pendentes e conciliadas. */
  readonly situacao?: SituacaoDaLinha | undefined;
  readonly inicio?: string | undefined;
  readonly fim?: string | undefined;
}

export interface ConsultaDoExtrato {
  readonly conta: ContaDoExtratoGravado;
  readonly filtros: FiltrosDoExtrato;
  readonly apos: PosicaoNoExtrato | null;
  /** Lê um a mais para saber se há próxima página. */
  readonly quantos: number;
}

export interface LinhasDaEmpresa {
  readonly organizacaoId: string;
  readonly ids: readonly string[];
}

const Linhas = z.array(
  z.object({
    id: z.uuid(),
    contaId: z.uuid(),
    importacaoId: z.uuid(),
    data: z.string().transform((texto) => DataDeNegocio.deTexto(texto)),
    valor: z.string().transform((texto) => Dinheiro.deTextoComSinal(texto)),
    descricao: z.string(),
    documento: z.string().nullable(),
    anulada: z.boolean(),
  }),
);
export type LinhaLida = z.infer<typeof Linhas>[number];

const Conciliadas = z.array(z.object({ linhaId: z.uuid(), conciliacaoId: z.uuid() }));
export type LinhaConciliada = z.infer<typeof Conciliadas>[number];

const COLUNAS = Prisma.sql`
  e.id, e.conta_id AS "contaId", e.importacao_id AS "importacaoId", e.data::text AS data,
  e.valor::text AS valor, e.descricao, e.documento, e.anulada_em IS NOT NULL AS anulada`;

function opcional(valor: string | undefined, fragmento: (valor: string) => Prisma.Sql): Prisma.Sql {
  return valor === undefined ? Prisma.empty : fragmento(valor);
}

const daConta = ({ conta, filtros, apos }: ConsultaDoExtrato): Prisma.Sql => Prisma.sql`
  e.organizacao_id = ${conta.organizacaoId}::uuid AND e.conta_id = ${conta.contaId}::uuid
  ${opcional(filtros.inicio, (data) => Prisma.sql`AND e.data >= ${data}::date`)}
  ${opcional(filtros.fim, (data) => Prisma.sql`AND e.data <= ${data}::date`)}
  ${aposA(apos)}`;

const pagina = ({ quantos }: ConsultaDoExtrato): Prisma.Sql => Prisma.sql`
  ORDER BY e.data DESC, e.id DESC LIMIT ${quantos}`;

type Leitura = (tx: Tx, consulta: ConsultaDoExtrato) => Promise<unknown[]>;

/** De trás para frente pelo `extrato_linhas_conta_ix`, já na ordem: para no LIMIT. */
const semAsAnuladas: Leitura = async (tx, consulta) => tx.$queryRaw<unknown[]>`
  SELECT ${COLUNAS} FROM extrato_linhas e
   WHERE ${daConta(consulta)} AND e.anulada_em IS NULL ${pagina(consulta)}`;

/** Sem índice próprio: lê as linhas da conta e ordena. Consulta rara. */
const anuladas: Leitura = async (tx, consulta) => tx.$queryRaw<unknown[]>`
  SELECT ${COLUNAS} FROM extrato_linhas e
   WHERE ${daConta(consulta)} AND e.anulada_em IS NOT NULL ${pagina(consulta)}`;

/**
 * Cruza de uma vez as linhas da conta com as que estão numa conciliação ativa. Procurar a conciliação linha a
 * linha até encher a página depende da estatística e de quantas a pessoa já conciliou.
 */
const cruzando =
  (ocupada: Prisma.Sql): Leitura =>
  async (tx, consulta) =>
    consultarPorConjunto(
      tx,
      async () => tx.$queryRaw<unknown[]>`
        WITH ocupadas AS MATERIALIZED (
          SELECT i.extrato_linha_id AS id FROM conciliacao_itens i
           WHERE i.organizacao_id = ${consulta.conta.organizacaoId}::uuid
             AND i.conta_id = ${consulta.conta.contaId}::uuid
             AND i.ativo AND i.extrato_linha_id IS NOT NULL)
        SELECT ${COLUNAS} FROM extrato_linhas e LEFT JOIN ocupadas o ON o.id = e.id
         WHERE ${daConta(consulta)} AND e.anulada_em IS NULL AND ${ocupada} ${pagina(consulta)}`,
    );

const POR_SITUACAO: Readonly<Record<SituacaoDaLinha, Leitura>> = {
  pendente: cruzando(Prisma.sql`o.id IS NULL`),
  conciliada: cruzando(Prisma.sql`o.id IS NOT NULL`),
  anulada: anuladas,
};

/** O extrato confirmado da conta para consulta, da data mais nova para a mais antiga. */
export class LinhasDoExtratoRepository {
  async listar(tx: Tx, consulta: ConsultaDoExtrato): Promise<LinhaLida[]> {
    const { situacao } = consulta.filtros;
    const ler = situacao === undefined ? semAsAnuladas : POR_SITUACAO[situacao];
    return Linhas.parse(await ler(tx, consulta));
  }

  /** Das linhas de `ids`, as que estão numa conciliação ativa (no máximo uma cada), numa consulta só. */
  async conciliadas(tx: Tx, { organizacaoId, ids }: LinhasDaEmpresa): Promise<LinhaConciliada[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT i.extrato_linha_id AS "linhaId", i.conciliacao_id AS "conciliacaoId" FROM conciliacao_itens i
       WHERE i.organizacao_id = ${organizacaoId}::uuid AND i.extrato_linha_id = ANY(${[...ids]}::uuid[])
         AND i.ativo`;
    return Conciliadas.parse(linhas);
  }
}
