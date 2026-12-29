import { z } from 'zod';
import { AVISOS_DO_LANCAMENTO } from '../../../domain/extratos/leitor-de-extrato.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { CentavosComSinalSchema } from '../../../shared/sql/centavos.js';
import type { ChaveDaImportacao } from './importacoes.repository.js';
import {
  type LinhaAGravar,
  type LinhaDaPrevia,
  MOTIVOS_NA_PREVIA,
  SITUACOES_NA_PREVIA,
  type SituacaoNaPrevia,
} from './linha-da-previa.js';

/** Um INSERT por lote: nem um comando enorme, nem uma ida ao banco por linha. */
const LINHAS_POR_LOTE = 1_000;

export interface ConsultaDaPrevia {
  readonly importacao: ChaveDaImportacao;
  readonly situacao?: SituacaoNaPrevia | undefined;
  /** Última posição já lida; 0 = do começo. */
  readonly apos: number;
  readonly quantos: number;
}

export interface PeriodoDaSoma {
  readonly de: DataDeNegocio;
  readonly ate: DataDeNegocio;
}

export interface EscolhaAConferir {
  readonly importacao: ChaveDaImportacao;
  /** O corte da conta agora. */
  readonly corte: DataDeNegocio;
  /** Posições das possíveis duplicadas que a pessoa quer levar. */
  readonly aceitas: readonly number[];
}

export interface ConferenciaDaEscolha {
  /** O corte de agora deixou de fora uma linha que entraria, ou faria valer uma ignorada por ele. */
  readonly corteMudouLinhas: boolean;
  /** As aceitas que não são possível duplicada desta importação. */
  readonly naoSaoDuplicadas: readonly number[];
}

/** As linhas da prévia `l` que vão ao extrato: todas as novas e as possíveis duplicadas aceitas. */
export const queEntram = (aceitas: readonly number[]): Prisma.Sql =>
  Prisma.sql`(l.situacao = 'nova'
              OR (l.situacao = 'possivel_duplicada' AND l.posicao = ANY(${[...aceitas]}::int[])))`;

const LinhasDaConferencia = z.tuple([
  z.object({ corte_mudou_linhas: z.boolean(), nao_sao_duplicadas: z.array(z.number().int()) }),
]);
const LinhasLidas = z.array(
  z.object({
    id: z.uuid(),
    posicao: z.number().int(),
    situacao: z.enum(SITUACOES_NA_PREVIA),
    motivo: z.enum(MOTIVOS_NA_PREVIA).nullable(),
    data: z.string().nullable(),
    valor: z.string().nullable(),
    descricao: z.string(),
    documento: z.string().nullable(),
    avisos: z.array(z.enum(AVISOS_DO_LANCAMENTO)),
  }),
);
const Soma = z.tuple([z.object({ centavos: CentavosComSinalSchema })]);

function deLinha({ data, valor, ...linha }: z.infer<typeof LinhasLidas>[number]): LinhaDaPrevia {
  return {
    ...linha,
    data: data === null ? null : DataDeNegocio.deTexto(data),
    valor: valor === null ? null : Dinheiro.deTextoComSinal(valor),
  };
}

/** As linhas da pré-visualização (`importacao_linhas`): só entram com a importação `processando` e não mudam. */
export class ImportacaoLinhasRepository {
  constructor(private readonly novoId: () => string) {}

  async gravar(tx: Tx, importacao: ChaveDaImportacao, linhas: readonly LinhaAGravar[]): Promise<void> {
    for (let inicio = 0; inicio < linhas.length; inicio += LINHAS_POR_LOTE) {
      await this.gravarLote(tx, importacao, linhas.slice(inicio, inicio + LINHAS_POR_LOTE));
    }
  }

  /** Na ordem do arquivo. */
  async listar(tx: Tx, consulta: ConsultaDaPrevia): Promise<LinhaDaPrevia[]> {
    const { importacao, situacao, apos, quantos } = consulta;
    const daSituacao = situacao === undefined ? Prisma.empty : Prisma.sql`AND l.situacao = ${situacao}`;
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT l.id, l.posicao, l.situacao, l.motivo, l.data::text AS data, l.valor::text AS valor, l.descricao,
             l.documento, l.avisos
        FROM importacao_linhas l
       WHERE l.organizacao_id = ${importacao.organizacaoId}::uuid AND l.importacao_id = ${importacao.id}::uuid
         AND l.posicao > ${apos} ${daSituacao}
       ORDER BY l.posicao
       LIMIT ${quantos}`;
    return LinhasLidas.parse(linhas).map(deLinha);
  }

  /** A escolha da pessoa e a prévia contra a conta de agora. */
  async conferirEscolha(
    tx: Tx,
    { importacao, corte, aceitas }: EscolhaAConferir,
  ): Promise<ConferenciaDaEscolha> {
    const daImportacao = Prisma.sql`l.organizacao_id = ${importacao.organizacaoId}::uuid
                                    AND l.importacao_id = ${importacao.id}::uuid`;
    const dia = Prisma.sql`${corte.paraTexto()}::date`;
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT EXISTS (SELECT 1 FROM importacao_linhas l
                      WHERE ${daImportacao}
                        AND ((l.motivo = 'antes_do_corte' AND l.data >= ${dia})
                             OR (${queEntram(aceitas)} AND l.data < ${dia}))) AS corte_mudou_linhas,
             ARRAY(SELECT p FROM unnest(${[...aceitas]}::int[]) AS p
                   EXCEPT
                   SELECT l.posicao FROM importacao_linhas l
                    WHERE ${daImportacao} AND l.situacao = 'possivel_duplicada'
                   ORDER BY 1) AS nao_sao_duplicadas`;
    const [lida] = LinhasDaConferencia.parse(linhas);
    return { corteMudouLinhas: lida.corte_mudou_linhas, naoSaoDuplicadas: lida.nao_sao_duplicadas };
  }

  /** Quanto somam as novas do período. */
  async somarNovas(tx: Tx, importacao: ChaveDaImportacao, { de, ate }: PeriodoDaSoma): Promise<Dinheiro> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT (COALESCE(SUM(l.valor), 0) * 100)::numeric(38, 0)::text AS centavos FROM importacao_linhas l
       WHERE l.organizacao_id = ${importacao.organizacaoId}::uuid AND l.importacao_id = ${importacao.id}::uuid
         AND l.situacao = 'nova' AND l.data BETWEEN ${de.paraTexto()}::date AND ${ate.paraTexto()}::date`;
    return Soma.parse(linhas)[0].centavos;
  }

  private async gravarLote(
    tx: Tx,
    { id, organizacaoId }: ChaveDaImportacao,
    linhas: readonly LinhaAGravar[],
  ): Promise<void> {
    const lote = linhas.map(({ data, valor, impressaoDigital, ...linha }) => ({
      ...linha,
      id: this.novoId(),
      data: data?.paraTexto(),
      valor: valor?.paraDecimal(),
      impressao_digital: impressaoDigital,
    }));
    await tx.$executeRaw`
      INSERT INTO importacao_linhas (id, organizacao_id, importacao_id, posicao, situacao, motivo, data, valor,
                                     descricao, documento, fitid, impressao_digital, ocorrencia, avisos)
      SELECT l.id, ${organizacaoId}::uuid, ${id}::uuid, l.posicao, l.situacao, l.motivo, l.data, l.valor,
             l.descricao, l.documento, l.fitid, l.impressao_digital, l.ocorrencia, l.avisos
        FROM jsonb_to_recordset(${JSON.stringify(lote)}::jsonb)
          AS l(id uuid, posicao int, situacao text, motivo text, data date, valor numeric, descricao text,
               documento text, fitid text, impressao_digital text, ocorrencia int, avisos text[])`;
  }
}
