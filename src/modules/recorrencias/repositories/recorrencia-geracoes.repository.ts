import { z } from 'zod';
import { STATUS_DO_TITULO, type StatusDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ChaveDaRecorrencia } from './recorrencias.repository.js';

export interface TituloGerado {
  readonly id: string;
  /** A data da recorrência que o gerou, mesmo que o título tenha sido editado depois. */
  readonly vencimento: DataDeNegocio;
  readonly valor: Dinheiro;
  readonly status: StatusDoTitulo;
}

export interface PeriodoDosGerados {
  readonly chave: ChaveDaRecorrencia;
  readonly desde: DataDeNegocio;
  /** Exclusiva; nula = sem fim. */
  readonly antesDe: DataDeNegocio | null;
  readonly quantos: number;
}

export interface PaginaDosGerados {
  readonly chave: ChaveDaRecorrencia;
  /** A última data da página anterior; nula = do começo. */
  readonly aposData: string | null;
  readonly quantos: number;
}

export interface NovaGeracao {
  readonly id: string;
  readonly chave: ChaveDaRecorrencia;
  readonly data: DataDeNegocio;
  readonly tituloId: string;
}

const LinhasDosGerados = z.array(
  z.object({
    id: z.uuid(),
    data_referencia: z.string(),
    valor_total: z.string(),
    status: z.enum(STATUS_DO_TITULO),
  }),
);

const geradosDe = (linhas: unknown[]): TituloGerado[] =>
  LinhasDosGerados.parse(linhas).map((linha) => ({
    id: linha.id,
    vencimento: DataDeNegocio.deTexto(linha.data_referencia),
    valor: Dinheiro.deTexto(linha.valor_total),
    status: linha.status,
  }));

/** Os títulos que a recorrência gerou. */
export class RecorrenciaGeracoesRepository {
  /** Em `comSistema`, depois do título e antes de avançar a próxima data: o banco confere que era ela. */
  async inserir(tx: Tx, { id, chave, data, tituloId }: NovaGeracao): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO recorrencia_geracoes (id, organizacao_id, recorrencia_id, data_referencia, titulo_id)
      VALUES (${id}::uuid, ${chave.organizacaoId}::uuid, ${chave.id}::uuid, ${data.paraTexto()}::date,
              ${tituloId}::uuid)`;
  }

  /** Algum título saiu com data em `desde` ou depois, mesmo cancelado (D116 f). */
  async existeDesde(
    tx: Tx,
    { organizacaoId, id }: ChaveDaRecorrencia,
    desde: DataDeNegocio,
  ): Promise<boolean> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM recorrencia_geracoes
       WHERE organizacao_id = ${organizacaoId}::uuid AND recorrencia_id = ${id}::uuid
         AND data_referencia >= ${desde.paraTexto()}::date
       LIMIT 1`;
    return linhas.length > 0;
  }

  /** Os não cancelados do período, por data. */
  async naoCancelados(tx: Tx, periodo: PeriodoDosGerados): Promise<TituloGerado[]> {
    const { chave, desde, antesDe, quantos } = periodo;
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT t.id, g.data_referencia::text AS data_referencia, t.valor_total::text AS valor_total, t.status
        FROM recorrencia_geracoes g
        JOIN titulos t ON t.id = g.titulo_id AND (t.organizacao_id = g.organizacao_id) IS TRUE
       WHERE g.organizacao_id = ${chave.organizacaoId}::uuid AND g.recorrencia_id = ${chave.id}::uuid
         AND g.data_referencia >= ${desde.paraTexto()}::date
         AND g.data_referencia < coalesce(${antesDe?.paraTexto() ?? null}::date, 'infinity'::date)
         AND t.status <> 'cancelado'
       ORDER BY g.data_referencia
       LIMIT ${quantos}`;
    return geradosDe(linhas);
  }

  /** Todos, inclusive cancelados, da data mais nova à mais antiga (D119 h); a data não se repete. */
  async pagina(tx: Tx, { chave, aposData, quantos }: PaginaDosGerados): Promise<TituloGerado[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT t.id, g.data_referencia::text AS data_referencia, t.valor_total::text AS valor_total, t.status
        FROM recorrencia_geracoes g
        JOIN titulos t ON t.id = g.titulo_id AND (t.organizacao_id = g.organizacao_id) IS TRUE
       WHERE g.organizacao_id = ${chave.organizacaoId}::uuid AND g.recorrencia_id = ${chave.id}::uuid
         AND g.data_referencia < coalesce(${aposData}::date, 'infinity'::date)
       ORDER BY g.data_referencia DESC
       LIMIT ${quantos}`;
    return geradosDe(linhas);
  }
}
