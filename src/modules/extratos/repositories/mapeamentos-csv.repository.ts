import { z } from 'zod';
import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { ConfigDoMapeamentoSchema } from '../validators/config-do-mapeamento.js';

/** O que a empresa edita; a conta fica de fora, porque não muda. */
export interface CamposDoMapeamentoCsv {
  readonly nome: string;
  readonly config: MapeamentoCsv;
  readonly ativo: boolean;
}

export interface ChaveDoMapeamentoCsv {
  readonly organizacaoId: string;
  readonly id: string;
}

/** Um modelo da empresa, como gravado. `contaId` nulo serve a qualquer conta. */
export interface DadosDoMapeamentoCsv extends CamposDoMapeamentoCsv {
  readonly id: string;
  readonly contaId: string | null;
  readonly versao: number;
}

export interface NovoMapeamentoCsv extends ChaveDoMapeamentoCsv {
  readonly contaId: string | null;
  readonly nome: string;
  readonly config: MapeamentoCsv;
}

/** Só grava se a linha ainda está na versão lida. */
export interface AlteracaoDoMapeamentoCsv extends ChaveDoMapeamentoCsv {
  readonly versao: number;
  readonly campos: CamposDoMapeamentoCsv;
}

export interface FiltroDeMapeamentosCsv {
  readonly organizacaoId: string;
  readonly contaId?: string | undefined;
  readonly ativo?: boolean | undefined;
}

const LinhasDoMapeamento = z.array(
  z.object({
    id: z.uuid(),
    conta_id: z.uuid().nullable(),
    nome: z.string(),
    config: ConfigDoMapeamentoSchema,
    ativo: z.boolean(),
    versao: z.number().int(),
  }),
);

/** Trava de aplicação das criações da empresa (`travarCriacao`). */
const TRAVA_DA_CRIACAO = 'mapeamentos_csv';
const Contagem = z.tuple([z.object({ total: z.number().int() })]);

const COLUNAS = Prisma.sql`id, conta_id, nome::text AS nome, config, ativo, versao`;

const deLinhas = (linhas: unknown[]): DadosDoMapeamentoCsv[] =>
  LinhasDoMapeamento.parse(linhas).map(({ conta_id: contaId, ...resto }) => ({ ...resto, contaId }));

const primeira = (linhas: unknown[]): DadosDoMapeamentoCsv | null => deLinhas(linhas)[0] ?? null;

/** `mapeamentos_csv` (S7.5), sempre em `comTenant`, com a empresa em toda consulta. Sem DELETE. */
export class MapeamentosCsvRepository {
  /** Com `contaId`, os da conta e os gerais. Por nome. */
  async listar(tx: Tx, filtro: FiltroDeMapeamentosCsv): Promise<DadosDoMapeamentoCsv[]> {
    const { organizacaoId, contaId, ativo } = filtro;
    const daConta =
      contaId === undefined
        ? Prisma.empty
        : Prisma.sql`AND (conta_id = ${contaId}::uuid OR conta_id IS NULL)`;
    const naSituacao = ativo === undefined ? Prisma.empty : Prisma.sql`AND ativo = ${ativo}`;
    return deLinhas(
      await tx.$queryRaw<unknown[]>`
        SELECT ${COLUNAS} FROM mapeamentos_csv
         WHERE organizacao_id = ${organizacaoId}::uuid ${daConta} ${naSituacao}
         ORDER BY mapeamentos_csv.nome, id`,
    );
  }

  async obter(tx: Tx, chave: ChaveDoMapeamentoCsv): Promise<DadosDoMapeamentoCsv | null> {
    return this.ler(tx, chave, Prisma.empty);
  }

  async travar(tx: Tx, chave: ChaveDoMapeamentoCsv): Promise<DadosDoMapeamentoCsv | null> {
    return this.ler(tx, chave, Prisma.sql`FOR UPDATE`);
  }

  /** Põe em fila, até o fim da transação, as criações da empresa: a contagem não corre. */
  async travarCriacao(tx: Tx, organizacaoId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DA_CRIACAO}), hashtext(${organizacaoId}::uuid::text))`;
  }

  /** Ativos e inativos: nenhum se apaga. */
  async contar(tx: Tx, organizacaoId: string): Promise<number> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT count(*)::int AS total FROM mapeamentos_csv WHERE organizacao_id = ${organizacaoId}::uuid`;
    return Contagem.parse(linhas)[0].total;
  }

  /** Nasce ativo. Nome repetido estoura `23505` (`mapeamentos_csv_nome_uk`). */
  async criar(tx: Tx, novo: NovoMapeamentoCsv): Promise<DadosDoMapeamentoCsv> {
    const criado = primeira(
      await tx.$queryRaw<unknown[]>`
        INSERT INTO mapeamentos_csv (id, organizacao_id, conta_id, nome, config)
        VALUES (${novo.id}::uuid, ${novo.organizacaoId}::uuid, ${novo.contaId}::uuid, ${novo.nome},
                ${JSON.stringify(novo.config)}::jsonb)
        RETURNING ${COLUNAS}`,
    );
    if (criado === null) throw new Error('INSERT de mapeamento CSV sem RETURNING');
    return criado;
  }

  /** Sobe a `versao`. `null` se ela mudou desde a leitura. */
  async atualizar(tx: Tx, alteracao: AlteracaoDoMapeamentoCsv): Promise<DadosDoMapeamentoCsv | null> {
    const { nome, config, ativo } = alteracao.campos;
    return primeira(
      await tx.$queryRaw<unknown[]>`
        UPDATE mapeamentos_csv
           SET nome = ${nome}, config = ${JSON.stringify(config)}::jsonb, ativo = ${ativo},
               versao = versao + 1, updated_at = now()
         WHERE id = ${alteracao.id}::uuid AND organizacao_id = ${alteracao.organizacaoId}::uuid
           AND versao = ${alteracao.versao}
        RETURNING ${COLUNAS}`,
    );
  }

  private async ler(
    tx: Tx,
    chave: ChaveDoMapeamentoCsv,
    trava: Prisma.Sql,
  ): Promise<DadosDoMapeamentoCsv | null> {
    return primeira(
      await tx.$queryRaw<unknown[]>`
        SELECT ${COLUNAS} FROM mapeamentos_csv
         WHERE id = ${chave.id}::uuid AND organizacao_id = ${chave.organizacaoId}::uuid
         ${trava}`,
    );
  }
}
