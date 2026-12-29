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
