import { z } from 'zod';
import {
  STATUS_DO_TITULO,
  TIPOS_DO_TITULO,
  type StatusDoTitulo,
  type TipoDoTitulo,
} from '../../../domain/titulos/titulo.maquina.js';
import { Competencia } from '../../../domain/valores/competencia.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { CentavosSchema } from '../../../shared/sql/centavos.js';
import { DADOS_DE_PAGAMENTO_MUDARAM } from './cadastro-alterado.sql.js';
import { filtrosDosTitulos, type ConsultaFiltrada } from './filtros-dos-titulos.sql.js';

/** Um título na lista, com os números das parcelas já somados no banco. */
export interface DadosDoResumo {
  readonly id: string;
  readonly tipo: TipoDoTitulo;
  readonly status: StatusDoTitulo;
  readonly pessoa: { readonly id: string; readonly nome: string };
  readonly descricao: string;
  readonly documentoNumero: string | null;
  readonly competencia: Competencia;
  readonly valorTotal: Dinheiro;
  readonly valorBaixado: Dinheiro;
  readonly saldo: Dinheiro;
  readonly quantidadeDeParcelas: number;
  readonly parcelasLiquidadas: number;
  readonly proximoVencimento: DataDeNegocio | null;
  readonly vencido: boolean;
  /** Desde a primeira aprovação (D79), em qualquer tipo e status: o aviso é `cadastroAlterado`. */
  readonly dadosDePagamentoMudaram: boolean;
  readonly criadoEm: Date;
  readonly versao: number;
}

export interface ConsultaDeTitulos extends ConsultaFiltrada {
  /** Lê um a mais para saber se há próxima página. */
  readonly quantos: number;
  /** Id do último título da página anterior (ordem decrescente de id). */
  readonly aposId: string | null;
}

/** Somas de um tipo, em centavos exatos (D53 h). */
export interface TotaisDoTipo {
  readonly quantidade: number;
  readonly valorTotal: Dinheiro;
  readonly valorBaixado: Dinheiro;
  readonly saldo: Dinheiro;
  readonly saldoVencido: Dinheiro;
}

export type TotaisPorTipo = Readonly<Partial<Record<TipoDoTitulo, TotaisDoTipo>>>;

const LinhaDoResumo = z.object({
  id: z.uuid(),
  tipo: z.enum(TIPOS_DO_TITULO),
  status: z.enum(STATUS_DO_TITULO),
  pessoa_id: z.uuid(),
  pessoa_nome: z.string(),
  descricao: z.string(),
  documento_numero: z.string().nullable(),
  competencia: z.string(),
  valor_total: z.string(),
  criado_em: z.date(),
  versao: z.number().int(),
  dados_de_pagamento_mudaram: z.boolean(),
  quantidade_de_parcelas: z.number().int(),
  parcelas_liquidadas: z.number().int(),
  valor_baixado: z.string(),
  saldo: z.string(),
  proximo_vencimento: z.string().nullable(),
  vencido: z.boolean(),
});

const LinhaDosTotais = z.object({
  tipo: z.enum(TIPOS_DO_TITULO),
  quantidade: z.number().int(),
  valor_total: CentavosSchema,
  valor_baixado: CentavosSchema,
  saldo: CentavosSchema,
  saldo_vencido: CentavosSchema,
});

function resumoDe(linha: z.infer<typeof LinhaDoResumo>): DadosDoResumo {
  return {
    id: linha.id,
    tipo: linha.tipo,
    status: linha.status,
    pessoa: { id: linha.pessoa_id, nome: linha.pessoa_nome },
    descricao: linha.descricao,
    documentoNumero: linha.documento_numero,
    competencia: Competencia.deTexto(linha.competencia),
    valorTotal: Dinheiro.deTexto(linha.valor_total),
    valorBaixado: Dinheiro.deTexto(linha.valor_baixado),
    saldo: Dinheiro.deTexto(linha.saldo),
    quantidadeDeParcelas: linha.quantidade_de_parcelas,
    parcelasLiquidadas: linha.parcelas_liquidadas,
    proximoVencimento:
      linha.proximo_vencimento === null ? null : DataDeNegocio.deTexto(linha.proximo_vencimento),
    vencido: linha.vencido,
    dadosDePagamentoMudaram: linha.dados_de_pagamento_mudaram,
    criadoEm: linha.criado_em,
    versao: linha.versao,
  };
}

function aposO(aposId: string | null): Prisma.Sql {
  return aposId === null ? Prisma.empty : Prisma.sql`AND t.id < ${aposId}::uuid`;
}

/**
 * Números do título `pg` a partir das parcelas: no título cancelado as parcelas (canceladas)
 * contam na quantidade; saldo só das não canceladas; próximo vencimento e vencido só de aberta e
 * parcial (o próximo pode estar no passado). O baixado soma todas: parcela com baixa nunca é
 * cancelada (RN-05).
 */
function numerosDoResumo(hoje: string): Prisma.Sql {
  return Prisma.sql`
    SELECT (count(*) FILTER (WHERE pa.status <> 'cancelada' OR pg.status = 'cancelado'))::int
             AS quantidade_de_parcelas,
           (count(*) FILTER (WHERE pa.status = 'liquidada'))::int AS parcelas_liquidadas,
           COALESCE(sum(pa.valor_baixado), 0)::numeric(15, 2)::text AS valor_baixado,
           COALESCE(sum(pa.valor - pa.valor_baixado) FILTER (WHERE pa.status <> 'cancelada'), 0)
             ::numeric(15, 2)::text AS saldo,
           (min(pa.vencimento) FILTER (WHERE pa.status IN ('aberta', 'parcial')))::text AS proximo_vencimento,
           COALESCE(bool_or(pa.status IN ('aberta', 'parcial') AND pa.vencimento < ${hoje}::date), false)
             AS vencido
      FROM parcelas pa
     WHERE pa.organizacao_id = pg.organizacao_id AND pa.titulo_id = pg.id`;
}

/**
 * Baixado, saldo (não canceladas) e saldo vencido (aberta e parcial antes de hoje) do título `t`.
 * O baixado soma todas as parcelas: parcela com baixa nunca é cancelada (RN-05), então a cancelada tem 0.
 */
function somasDoTitulo(hoje: string): Prisma.Sql {
  return Prisma.sql`
    SELECT COALESCE(sum(pa.valor_baixado), 0) AS valor_baixado,
           COALESCE(sum(pa.valor - pa.valor_baixado) FILTER (WHERE pa.status <> 'cancelada'), 0) AS saldo,
           COALESCE(sum(pa.valor - pa.valor_baixado)
             FILTER (WHERE pa.status IN ('aberta', 'parcial') AND pa.vencimento < ${hoje}::date), 0)
             AS saldo_vencido
      FROM parcelas pa
     WHERE pa.organizacao_id = t.organizacao_id AND pa.titulo_id = t.id`;
}

function porTipo(linhas: readonly z.infer<typeof LinhaDosTotais>[]): TotaisPorTipo {
  const totais: Partial<Record<TipoDoTitulo, TotaisDoTipo>> = {};
  for (const { tipo, ...linha } of linhas) {
    totais[tipo] = {
      quantidade: linha.quantidade,
      valorTotal: linha.valor_total,
      valorBaixado: linha.valor_baixado,
      saldo: linha.saldo,
      saldoVencido: linha.saldo_vencido,
    };
  }
  return totais;
}

/**
 * Leitura da lista e dos totais de títulos (D53), sempre em `comTenant` e pela empresa no
 * `WHERE`. A lista pagina pelo id (UUIDv7, do mais novo ao mais antigo) e soma as parcelas de cada
 * título da página num LATERAL (sem N+1). Os totais saem em centavos `numeric(38,0)`.
 */
export class ListagemDeTitulosRepository {
  async listar(tx: Tx, consulta: ConsultaDeTitulos): Promise<DadosDoResumo[]> {
    const hoje = consulta.hoje.paraTexto();
    const linhas = await tx.$queryRaw<unknown[]>`
      WITH pagina AS (
        SELECT t.id, t.organizacao_id, t.tipo, t.status, t.pessoa_id, p.nome AS pessoa_nome, t.descricao,
               t.documento_numero, to_char(t.competencia, 'YYYY-MM') AS competencia,
               t.valor_total::text AS valor_total, t.created_at AS criado_em, t.versao,
               ${DADOS_DE_PAGAMENTO_MUDARAM} AS dados_de_pagamento_mudaram
          FROM titulos t
          JOIN pessoas p ON p.id = t.pessoa_id AND (p.organizacao_id = t.organizacao_id) IS TRUE
         WHERE ${filtrosDosTitulos(consulta)} ${aposO(consulta.aposId)}
         ORDER BY t.id DESC
         LIMIT ${consulta.quantos})
      SELECT pg.id, pg.tipo, pg.status, pg.pessoa_id, pg.pessoa_nome, pg.descricao, pg.documento_numero,
             pg.competencia, pg.valor_total, pg.criado_em, pg.versao, pg.dados_de_pagamento_mudaram, a.*
        FROM pagina pg
       CROSS JOIN LATERAL (${numerosDoResumo(hoje)}) a
       ORDER BY pg.id DESC`;
    return z.array(LinhaDoResumo).parse(linhas).map(resumoDe);
  }

  /**
   * Por tipo; o tipo sem título não vem (quem chama completa com zero). Os títulos são filtrados à parte
   * (`OFFSET 0`): com a empresa do parâmetro também nas parcelas e a estatística de antes de ela entrar, o banco
   * relê todas as parcelas dela a cada título. O `IS TRUE` tira a empresa do índice das pessoas pelo mesmo motivo.
   */
  async totais(tx: Tx, consulta: ConsultaFiltrada): Promise<TotaisPorTipo> {
    const hoje = consulta.hoje.paraTexto();
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT t.tipo, count(*)::int AS quantidade,
             (sum(t.valor_total) * 100)::numeric(38, 0)::text AS valor_total,
             (sum(a.valor_baixado) * 100)::numeric(38, 0)::text AS valor_baixado,
             (sum(a.saldo) * 100)::numeric(38, 0)::text AS saldo,
             (sum(a.saldo_vencido) * 100)::numeric(38, 0)::text AS saldo_vencido
        FROM (SELECT t.id, t.organizacao_id, t.tipo, t.valor_total
                FROM titulos t
                JOIN pessoas p ON p.id = t.pessoa_id AND (p.organizacao_id = t.organizacao_id) IS TRUE
               WHERE ${filtrosDosTitulos(consulta)} OFFSET 0) t
       CROSS JOIN LATERAL (${somasDoTitulo(hoje)}) a
       GROUP BY t.tipo`;
    return porTipo(z.array(LinhaDosTotais).parse(linhas));
  }
}
