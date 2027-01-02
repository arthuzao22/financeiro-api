import { z } from 'zod';
import {
  competenciaDosMeses,
  type CompetenciaDaRecorrencia,
} from '../../../domain/recorrencias/competencia-da-recorrencia.js';
import type { EncargosDaRecorrencia } from '../../../domain/recorrencias/encargos-da-recorrencia.js';
import {
  FREQUENCIAS,
  type IntervaloDaRecorrencia,
  type NomeDaFrequencia,
  UNIDADES_DA_RECORRENCIA,
} from '../../../domain/recorrencias/montador-de-frequencia.js';
import {
  STATUS_DA_RECORRENCIA,
  type StatusDaRecorrencia,
} from '../../../domain/recorrencias/recorrencia.maquina.js';
import { TIPOS_DO_TITULO, type TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Percentual } from '../../../domain/valores/percentual.js';
import { Prisma } from '../../../infra/db/generated/client.js';

/** A linha de `recorrencias`, com o nome da pessoa. */
export interface ModeloDaRecorrencia {
  readonly id: string;
  readonly tipo: TipoDoTitulo;
  readonly status: StatusDaRecorrencia;
  readonly pessoa: { readonly id: string; readonly nome: string };
  readonly descricao: string;
  readonly contaPrevistaId: string | null;
  readonly competencia: CompetenciaDaRecorrencia;
  readonly encargos: EncargosDaRecorrencia;
  readonly frequencia: NomeDaFrequencia;
  readonly intervalo: IntervaloDaRecorrencia | null;
  readonly diaDeReferencia: number | null;
  readonly inicio: DataDeNegocio;
  readonly fim: DataDeNegocio | null;
  readonly ocorrenciasMax: number | null;
  readonly ocorrenciasGeradas: number;
  readonly antecedenciaDias: number;
  readonly proximaData: DataDeNegocio | null;
  /** Por que a próxima data não foi gerada, e desde quando. */
  readonly bloqueio: { readonly codigo: string; readonly desde: Date } | null;
  /** Quem confirmou a possível duplicidade da próxima data (D115 b); só auditado. */
  readonly duplicidadeConfirmadaPor: string | null;
  /** Até que vencimento a pessoa mandou gerar com atraso longo (D121 b); só auditado. */
  readonly atrasoLiberadoAte: DataDeNegocio | null;
  readonly criadaEm: Date;
  readonly versao: number;
}

export const LinhaDaRecorrencia = z.object({
  id: z.uuid(),
  tipo_titulo: z.enum(TIPOS_DO_TITULO),
  status: z.enum(STATUS_DA_RECORRENCIA),
  pessoa_id: z.uuid(),
  pessoa_nome: z.string(),
  descricao: z.string(),
  conta_prevista_id: z.uuid().nullable(),
  competencia_meses: z.number().int(),
  multa_pct: z.string(),
  juros_mes_pct: z.string(),
  desconto_valor: z.string(),
  desconto_dias: z.number().int().nullable(),
  frequencia: z.enum(FREQUENCIAS),
  intervalo: z.number().int().nullable(),
  unidade_intervalo: z.enum(UNIDADES_DA_RECORRENCIA).nullable(),
  dia_referencia: z.number().int().nullable(),
  inicio: z.string(),
  fim: z.string().nullable(),
  ocorrencias_max: z.number().int().nullable(),
  ocorrencias_geradas: z.number().int(),
  antecedencia_dias: z.number().int(),
  proxima_data: z.string().nullable(),
  bloqueio_codigo: z.string().nullable(),
  bloqueada_em: z.date().nullable(),
  duplicidade_confirmada_por: z.uuid().nullable(),
  atraso_liberado_ate: z.string().nullable(),
  criada_em: z.date(),
  versao: z.number().int(),
});

type Linha = z.infer<typeof LinhaDaRecorrencia>;

/** As colunas de `LinhaDaRecorrencia`, sobre `recorrencias r JOIN pessoas p`. */
export const COLUNAS_DA_RECORRENCIA = Prisma.sql`
  r.id, r.tipo_titulo, r.status, r.pessoa_id, p.nome AS pessoa_nome, r.descricao, r.conta_prevista_id,
  r.competencia_meses, r.multa_pct::text AS multa_pct, r.juros_mes_pct::text AS juros_mes_pct,
  r.desconto_valor::text AS desconto_valor, r.desconto_dias, r.frequencia, r.intervalo, r.unidade_intervalo,
  r.dia_referencia, r.inicio::text AS inicio, r.fim::text AS fim, r.ocorrencias_max, r.ocorrencias_geradas,
  r.antecedencia_dias, r.proxima_data::text AS proxima_data, r.bloqueio_codigo, r.bloqueada_em,
  r.duplicidade_confirmada_por, r.atraso_liberado_ate::text AS atraso_liberado_ate, r.created_at AS criada_em,
  r.versao`;

const dataOuNulo = (texto: string | null): DataDeNegocio | null =>
  texto === null ? null : DataDeNegocio.deTexto(texto);

function encargosDe(linha: Linha): EncargosDaRecorrencia {
  return {
    multa: Percentual.deTexto(linha.multa_pct),
    jurosAoMes: Percentual.deTexto(linha.juros_mes_pct),
    desconto: Dinheiro.deTexto(linha.desconto_valor),
    descontoDias: linha.desconto_dias,
  };
}

/** O banco guarda os dois campos do intervalo, ou nenhum. */
function intervaloDe({ unidade_intervalo: unidade, intervalo }: Linha): IntervaloDaRecorrencia | null {
  return unidade === null || intervalo === null ? null : { unidade, quantidade: intervalo };
}

/** Idem para o bloqueio. */
function bloqueioDe({
  bloqueio_codigo: codigo,
  bloqueada_em: desde,
}: Linha): ModeloDaRecorrencia['bloqueio'] {
  return codigo === null || desde === null ? null : { codigo, desde };
}

export function modeloDe(linha: Linha): ModeloDaRecorrencia {
  return {
    id: linha.id,
    tipo: linha.tipo_titulo,
    status: linha.status,
    pessoa: { id: linha.pessoa_id, nome: linha.pessoa_nome },
    descricao: linha.descricao,
    contaPrevistaId: linha.conta_prevista_id,
    competencia: competenciaDosMeses(linha.competencia_meses),
    encargos: encargosDe(linha),
    frequencia: linha.frequencia,
    intervalo: intervaloDe(linha),
    diaDeReferencia: linha.dia_referencia,
    inicio: DataDeNegocio.deTexto(linha.inicio),
    fim: dataOuNulo(linha.fim),
    ocorrenciasMax: linha.ocorrencias_max,
    ocorrenciasGeradas: linha.ocorrencias_geradas,
    antecedenciaDias: linha.antecedencia_dias,
    proximaData: dataOuNulo(linha.proxima_data),
    bloqueio: bloqueioDe(linha),
    duplicidadeConfirmadaPor: linha.duplicidade_confirmada_por,
    atrasoLiberadoAte: dataOuNulo(linha.atraso_liberado_ate),
    criadaEm: linha.criada_em,
    versao: linha.versao,
  };
}
