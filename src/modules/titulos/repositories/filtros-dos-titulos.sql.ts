import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { literalDoLike } from '../../../shared/sql/literal-do-like.js';
import { STATUS_DA_SITUACAO_DO_TITULO, type FiltrosDosTitulos } from '../validators/filtros-dos-titulos.js';

/** Os filtros já validados, a empresa e o "hoje" dela (o `vencidos` depende do fuso). */
export interface ConsultaFiltrada {
  readonly organizacaoId: string;
  readonly filtros: FiltrosDosTitulos;
  readonly hoje: DataDeNegocio;
}

const NADA = Prisma.empty;

function porTipoEPessoa(f: FiltrosDosTitulos): Prisma.Sql {
  const tipo = f.tipo === undefined ? NADA : Prisma.sql`AND t.tipo = ${f.tipo}`;
  const pessoa = f.pessoaId === undefined ? NADA : Prisma.sql`AND t.pessoa_id = ${f.pessoaId}::uuid`;
  return Prisma.sql`${tipo} ${pessoa}`;
}

/** D53 (e): competência "AAAA-MM" inclusiva (a coluna guarda o dia 1). */
function porCompetencia(f: FiltrosDosTitulos): Prisma.Sql {
  const de = f.competenciaDe?.primeiroDia().paraTexto();
  const ate = f.competenciaAte?.primeiroDia().paraTexto();
  const desde = de === undefined ? NADA : Prisma.sql`AND t.competencia >= ${de}::date`;
  const ateQuando = ate === undefined ? NADA : Prisma.sql`AND t.competencia <= ${ate}::date`;
  return Prisma.sql`${desde} ${ateQuando}`;
}

/**
 * D53 (d): alguma parcela com vencimento no intervalo (inclusivo). Parcela cancelada só conta no
 * título cancelado (parecer do finance-analyst: senão `situacao=cancelado` + período sai vazio).
 *
 * Sobre o banco, com a estatística de antes de a empresa entrar: o `IS TRUE` de fora o impede de trocar a busca por
 * um JOIN, que relê as parcelas dela a cada título; o de dentro, de entrar pelo índice do vencimento, que relê as do
 * período. Sobra a busca pelas parcelas do título.
 */
function porVencimento(f: FiltrosDosTitulos): Prisma.Sql {
  const { vencimentoDe: de, vencimentoAte: ate } = f;
  if (de === undefined && ate === undefined) return NADA;
  const desde = de === undefined ? NADA : Prisma.sql`AND (pv.vencimento >= ${de}::date) IS TRUE`;
  const ateQuando = ate === undefined ? NADA : Prisma.sql`AND (pv.vencimento <= ${ate}::date) IS TRUE`;
  return Prisma.sql`AND (EXISTS (
    SELECT 1 FROM parcelas pv
     WHERE pv.organizacao_id = t.organizacao_id AND pv.titulo_id = t.id
       AND (pv.status <> 'cancelada' OR t.status = 'cancelado') ${desde} ${ateQuando})) IS TRUE`;
}

/**
 * D53 (c): alguma parcela aberta ou parcial vencida antes de hoje (`false`: nenhuma). `IS TRUE`: ver
 * `porVencimento`.
 */
function porVencidos(f: FiltrosDosTitulos, hoje: DataDeNegocio): Prisma.Sql {
  if (f.vencidos === undefined) return NADA;
  const negacao = f.vencidos ? NADA : Prisma.sql`NOT`;
  return Prisma.sql`AND (${negacao} EXISTS (
    SELECT 1 FROM parcelas pa
     WHERE pa.organizacao_id = t.organizacao_id AND pa.titulo_id = t.id
       AND pa.status IN ('aberta', 'parcial') AND (pa.vencimento < ${hoje.paraTexto()}::date) IS TRUE)) IS TRUE`;
}

/** D53 (f): alguma linha do rateio na categoria ou no centro (id exato, sem as filhas). `IS TRUE`: ver `porVencimento`. */
function porRateio(f: FiltrosDosTitulos): Prisma.Sql {
  const categoria =
    f.categoriaId === undefined
      ? NADA
      : Prisma.sql`AND (EXISTS (SELECT 1 FROM titulo_rateios rc
          WHERE rc.organizacao_id = t.organizacao_id AND rc.titulo_id = t.id
            AND (rc.categoria_id = ${f.categoriaId}::uuid) IS TRUE)) IS TRUE`;
  const centro =
    f.centroDeCustoId === undefined
      ? NADA
      : Prisma.sql`AND (EXISTS (SELECT 1 FROM titulo_rateios rk
          WHERE rk.organizacao_id = t.organizacao_id AND rk.titulo_id = t.id
            AND (rk.centro_custo_id = ${f.centroDeCustoId}::uuid) IS TRUE)) IS TRUE`;
  return Prisma.sql`${categoria} ${centro}`;
}

/** D53 (g): texto literal (curingas escapados) na descrição, no documento ou no nome da pessoa (`p`). */
function porBusca(f: FiltrosDosTitulos): Prisma.Sql {
  if (f.busca === undefined) return NADA;
  const q = literalDoLike(f.busca);
  return Prisma.sql`AND (t.descricao ILIKE ${q} OR t.documento_numero ILIKE ${q}
                         OR p.nome ILIKE ${q} OR p.nome_fantasia ILIKE ${q})`;
}

/**
 * O `WHERE` comum da lista e dos totais, sobre `titulos t JOIN pessoas p`. Sempre pela empresa
 * (além do RLS) e pelos status da situação; cada filtro presente entra com E.
 */
export function filtrosDosTitulos(consulta: ConsultaFiltrada): Prisma.Sql {
  const { organizacaoId, filtros: f, hoje } = consulta;
  const status = [...STATUS_DA_SITUACAO_DO_TITULO[f.situacao]];
  return Prisma.sql`t.organizacao_id = ${organizacaoId}::uuid AND t.status = ANY(${status}::text[])
    ${porTipoEPessoa(f)} ${porCompetencia(f)} ${porVencimento(f)} ${porVencidos(f, hoje)}
    ${porRateio(f)} ${porBusca(f)}`;
}
