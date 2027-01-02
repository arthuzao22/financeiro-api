import { z } from 'zod';
import {
  type CompetenciaDaRecorrencia,
  MESES_DA_COMPETENCIA,
} from '../../../domain/recorrencias/competencia-da-recorrencia.js';
import type { EncargosDaRecorrencia } from '../../../domain/recorrencias/encargos-da-recorrencia.js';
import type { CamposDaRecorrencia } from '../../../domain/recorrencias/gerador-de-datas.js';
import type { TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { FiltrosDasRecorrencias } from '../validators/listar-recorrencias.validator.js';
import {
  COLUNAS_DA_RECORRENCIA,
  LinhaDaRecorrencia,
  modeloDe,
  type ModeloDaRecorrencia,
} from './linha-da-recorrencia.js';

export interface ChaveDaRecorrencia {
  readonly organizacaoId: string;
  readonly id: string;
}

/** Nasce ativa, sem título gerado e com a próxima data no início. */
export interface NovaRecorrencia extends ChaveDaRecorrencia, CamposDaRecorrencia {
  readonly tipo: TipoDoTitulo;
  readonly pessoaId: string;
  readonly descricao: string;
  readonly contaPrevistaId: string | null;
  readonly competencia: CompetenciaDaRecorrencia;
  readonly encargos: EncargosDaRecorrencia;
  readonly antecedenciaDias: number;
  readonly criadoPor: string;
}

export interface ConsultaDasRecorrencias {
  readonly organizacaoId: string;
  readonly filtros: FiltrosDasRecorrencias;
  /** Id da última da página anterior (ordem decrescente de id). */
  readonly aposId: string | null;
  /** Lê uma a mais para saber se há próxima página. */
  readonly quantas: number;
}

const NADA = Prisma.empty;

function filtrosDe({ filtros: f, aposId }: ConsultaDasRecorrencias): Prisma.Sql {
  const status = f.status === undefined ? NADA : Prisma.sql`AND r.status = ${f.status}`;
  const tipo = f.tipo === undefined ? NADA : Prisma.sql`AND r.tipo_titulo = ${f.tipo}`;
  const pessoa = f.pessoaId === undefined ? NADA : Prisma.sql`AND r.pessoa_id = ${f.pessoaId}::uuid`;
  const apos = aposId === null ? NADA : Prisma.sql`AND r.id < ${aposId}::uuid`;
  return Prisma.sql`${status} ${tipo} ${pessoa} ${apos}`;
}

/** As recorrências da empresa ativa (`comTenant`); rateio e valores têm repositório próprio. */
export class RecorrenciasRepository {
  async inserir(tx: Tx, nova: NovaRecorrencia): Promise<void> {
    const { encargos: e, inicio } = nova;
    await tx.$executeRaw`
      INSERT INTO recorrencias (id, organizacao_id, tipo_titulo, pessoa_id, descricao, conta_prevista_id,
                                competencia_meses, multa_pct, juros_mes_pct, desconto_valor, desconto_dias,
                                frequencia, intervalo, unidade_intervalo, dia_referencia, inicio, fim,
                                ocorrencias_max, antecedencia_dias, proxima_data, criado_por)
      VALUES (${nova.id}::uuid, ${nova.organizacaoId}::uuid, ${nova.tipo}, ${nova.pessoaId}::uuid,
              ${nova.descricao}, ${nova.contaPrevistaId}::uuid, ${MESES_DA_COMPETENCIA[nova.competencia]},
              ${e.multa.paraDecimal()}::numeric, ${e.jurosAoMes.paraDecimal()}::numeric,
              ${e.desconto.paraDecimal()}::numeric, ${e.descontoDias}, ${nova.frequencia},
              ${nova.intervalo?.quantidade ?? null}, ${nova.intervalo?.unidade ?? null},
              ${nova.diaDeReferencia}, ${inicio.paraTexto()}::date, ${nova.fim?.paraTexto() ?? null}::date,
              ${nova.ocorrenciasMax}, ${nova.antecedenciaDias}, ${inicio.paraTexto()}::date,
              ${nova.criadoPor}::uuid)`;
  }

  /** `null` se não é desta empresa. */
  async obter(tx: Tx, { organizacaoId, id }: ChaveDaRecorrencia): Promise<ModeloDaRecorrencia | null> {
    const filtro = Prisma.sql`r.organizacao_id = ${organizacaoId}::uuid AND r.id = ${id}::uuid`;
    return (await this.ler(tx, filtro))[0] ?? null;
  }

  /** Da mais nova à mais antiga (id UUIDv7). */
  async listar(tx: Tx, consulta: ConsultaDasRecorrencias): Promise<ModeloDaRecorrencia[]> {
    return this.ler(
      tx,
      Prisma.sql`r.organizacao_id = ${consulta.organizacaoId}::uuid ${filtrosDe(consulta)}
                 ORDER BY r.id DESC LIMIT ${consulta.quantas}`,
    );
  }

  /** O `IS TRUE` tira a empresa do índice das pessoas: em empresa nova, o banco releria todas a cada linha. */
  private async ler(tx: Tx, aPartirDoWhere: Prisma.Sql): Promise<ModeloDaRecorrencia[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT ${COLUNAS_DA_RECORRENCIA}
        FROM recorrencias r
        JOIN pessoas p ON p.id = r.pessoa_id AND (p.organizacao_id = r.organizacao_id) IS TRUE
       WHERE ${aPartirDoWhere}`;
    return z.array(LinhaDaRecorrencia).parse(linhas).map(modeloDe);
  }
}
