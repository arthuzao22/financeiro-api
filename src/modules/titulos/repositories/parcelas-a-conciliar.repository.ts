import { z } from 'zod';
import type { ParcelaComEncargos } from '../../../domain/baixas/baixa-sugerida.js';
import type { AlvoDaConciliacao } from '../../../domain/conciliacao/alvo-da-conciliacao.js';
import { JANELA_PADRAO_EM_DIAS } from '../../../domain/conciliacao/pesos-da-conciliacao.js';
import { RegraDeEncargos } from '../../../domain/titulos/regra-de-encargos.js';
import { TIPOS_DO_TITULO, type TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Percentual } from '../../../domain/valores/percentual.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';

export interface ParcelaAConciliar extends ParcelaComEncargos {
  readonly id: string;
  readonly numero: number;
  readonly dataProgramada: DataDeNegocio | null;
  readonly titulo: {
    readonly id: string;
    readonly tipo: TipoDoTitulo;
    readonly descricao: string;
    readonly documentoNumero: string | null;
  };
  /** O documento serve só para comparar com a descrição do extrato: não sai na resposta. */
  readonly pessoa: { readonly id: string; readonly nome: string; readonly documento: string | null };
}

/** As parcelas de um alvo iguais em tudo o que decide o valor. */
export interface CondicaoDeParcelas extends ParcelaComEncargos {
  /** Só para devolver em `BuscaDeParcelas.chaves`. */
  readonly chave: string;
  readonly tipo: TipoDoTitulo;
  readonly quantas: number;
}

export interface AlvosDaEmpresa {
  readonly organizacaoId: string;
  readonly alvos: readonly AlvoDaConciliacao[];
}

export interface BuscaDeParcelas extends AlvosDaEmpresa {
  /** Das condições que interessam. */
  readonly chaves: readonly string[];
}

const CamposDaCondicao = z.object({
  /** Posição do alvo, a partir de zero. */
  alvo: z.number().int(),
  valor: z.string(),
  valor_baixado: z.string(),
  vencimento: z.string(),
  multa_pct: z.string(),
  juros_mes_pct: z.string(),
  desconto_valor: z.string(),
  desconto_ate: z.string().nullable(),
});
const Condicoes = z.array(
  CamposDaCondicao.extend({
    chave: z.string(),
    tipo: z.enum(TIPOS_DO_TITULO),
    quantas: z.number().int(),
  }),
);
const Lidas = z.array(
  CamposDaCondicao.extend({
    id: z.uuid(),
    numero: z.number().int(),
    data_programada: z.string().nullable(),
    titulo: z.object({
      id: z.uuid(),
      tipo: z.enum(TIPOS_DO_TITULO),
      descricao: z.string(),
      documentoNumero: z.string().nullable(),
    }),
    pessoa: z.object({ id: z.uuid(), nome: z.string(), documento: z.string().nullable() }),
  }),
);

const dataDe = (texto: string | null): DataDeNegocio | null =>
  texto === null ? null : DataDeNegocio.deTexto(texto);

const comEncargos = (linha: z.infer<typeof CamposDaCondicao>): ParcelaComEncargos => ({
  valor: Dinheiro.deTexto(linha.valor),
  valorBaixado: Dinheiro.deTexto(linha.valor_baixado),
  vencimento: DataDeNegocio.deTexto(linha.vencimento),
  encargos: RegraDeEncargos.de({
    multa: Percentual.deTexto(linha.multa_pct),
    jurosAoMes: Percentual.deTexto(linha.juros_mes_pct),
    desconto: Dinheiro.deTexto(linha.desconto_valor),
    descontoAte: dataDe(linha.desconto_ate),
  }),
});

const parcelaDe = (linha: z.infer<typeof Lidas>[number]): ParcelaAConciliar => ({
  ...comEncargos(linha),
  id: linha.id,
  numero: linha.numero,
  dataProgramada: dataDe(linha.data_programada),
  titulo: linha.titulo,
  pessoa: linha.pessoa,
});

/** Multa e juros arredondam meio centavo cada, no máximo. */
const FOLGA_DO_ARREDONDAMENTO = '0.01';

/**
 * O saldo, o valor com desconto ou o saldo com multa e juros no dia do alvo. Só escolhe quem vale a pena
 * conferir, com folga nos juros: quem calcula os encargos é `encargosSugeridos`, no domínio.
 */
const PODE_TER_O_VALOR = Prisma.sql`(
  pa.valor - pa.valor_baixado = a.valor
  OR (a.data <= pa.desconto_ate AND pa.valor_baixado = 0 AND pa.valor - pa.desconto_valor = a.valor)
  OR (a.data > pa.vencimento AND pa.multa_pct + pa.juros_mes_pct > 0
      AND abs((pa.valor - pa.valor_baixado)
              * (1 + pa.multa_pct / 100 + pa.juros_mes_pct * (a.data - pa.vencimento) / 3000) - a.valor)
          <= ${FOLGA_DO_ARREDONDAMENTO}::numeric))`;

const naJanela = (coluna: Prisma.Sql): Prisma.Sql =>
  Prisma.sql`${coluna} BETWEEN a.janela_de AND a.janela_ate`;
const VENCE_NA_JANELA = naJanela(Prisma.sql`pa.vencimento`);
const AGENDADA_NA_JANELA = naJanela(Prisma.sql`pa.data_programada`);

/** Uma por condição e alvo, a mesma em qualquer página. */
const CHAVE = Prisma.sql`concat_ws('|', a.data, a.tipo, a.valor, pa.valor, pa.valor_baixado, pa.vencimento,
  pa.multa_pct, pa.juros_mes_pct, pa.desconto_valor, coalesce(pa.desconto_ate::text, ''))`;

/** Os que a parcela precisa ter para a conta de encargos. */
const DA_CONDICAO = Prisma.sql`pa.valor::text AS valor, pa.valor_baixado::text AS valor_baixado,
  pa.vencimento::text AS vencimento, pa.multa_pct::text AS multa_pct, pa.juros_mes_pct::text AS juros_mes_pct,
  pa.desconto_valor::text AS desconto_valor, pa.desconto_ate::text AS desconto_ate`;

/**
 * A janela vem pronta daqui, e o `OFFSET 0` impede o banco de levar a conta para dentro da busca: com RLS, o
 * Postgres a partir do 16.16 não usa `data - 3` da linha de fora como condição de índice (CVE-2026-116327), e
 * cada alvo releria todas as parcelas da empresa.
 */
function tabelaDos(alvos: readonly AlvoDaConciliacao[]): Prisma.Sql {
  const datas = alvos.map(({ data }) => data.paraTexto());
  const tipos = alvos.map(({ valor }): TipoDoTitulo => (valor.ehNegativo() ? 'pagar' : 'receber'));
  const valores = alvos.map(({ valor }) => valor.paraDecimal());
  return Prisma.sql`(SELECT (u.ordem - 1)::int AS alvo, u.data, u.tipo, abs(u.valor) AS valor,
           u.data - ${JANELA_PADRAO_EM_DIAS}::int AS janela_de, u.data + ${JANELA_PADRAO_EM_DIAS}::int AS janela_ate
    FROM unnest(${datas}::date[], ${tipos}::text[], ${valores}::numeric[])
         WITH ORDINALITY AS u(data, tipo, valor, ordem) OFFSET 0) a`;
}

/**
 * De cada alvo `a`, as parcelas que devem, de título aprovado (as que aceitam baixa), e podem ter o valor. A
 * que vence ou está agendada na janela é achada pelos índices das que devem.
 */
function queAceitamBaixa(organizacaoId: string, tambem = Prisma.empty): Prisma.Sql {
  const parte = (naData: Prisma.Sql): Prisma.Sql => Prisma.sql`
    SELECT pa.* FROM parcelas pa
     WHERE pa.organizacao_id = ${organizacaoId}::uuid AND pa.status IN ('aberta', 'parcial')
       AND pa.valor > pa.valor_baixado AND ${naData} AND ${PODE_TER_O_VALOR} ${tambem}
       AND (SELECT t.status = 'aberto' AND t.tipo = a.tipo AND t.organizacao_id = pa.organizacao_id
              FROM titulos t WHERE t.id = pa.titulo_id)`;
  return Prisma.sql`${parte(VENCE_NA_JANELA)}
    UNION ALL ${parte(Prisma.sql`${AGENDADA_NA_JANELA} AND NOT (${VENCE_NA_JANELA})`)}`;
}

/** As parcelas que podem ser de uma linha do extrato. */
export class ParcelasAConciliarRepository {
  /** Olha até `maximo` parcelas por alvo. */
  async contar(
    tx: Tx,
    { organizacaoId, alvos }: AlvosDaEmpresa,
    maximo: number,
  ): Promise<(CondicaoDeParcelas & { readonly alvo: number })[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT a.alvo, a.tipo, c.* FROM ${tabelaDos(alvos)}
       CROSS JOIN LATERAL (
         SELECT ${CHAVE} AS chave, ${DA_CONDICAO}, count(*)::int AS quantas
           FROM (${queAceitamBaixa(organizacaoId)} LIMIT ${maximo}) pa
          GROUP BY pa.valor, pa.valor_baixado, pa.vencimento, pa.multa_pct, pa.juros_mes_pct,
                   pa.desconto_valor, pa.desconto_ate) c`;
    return Condicoes.parse(linhas).map((linha) => ({
      ...comEncargos(linha),
      alvo: linha.alvo,
      chave: linha.chave,
      tipo: linha.tipo,
      quantas: linha.quantas,
    }));
  }

  /**
   * De cada alvo, pela ordem deles, as das condições pedidas, sem ordem entre si. O resto vem depois, uma a
   * uma, pela chave primária: o `OFFSET 0` impede o banco de trocar a ordem e, com a estatística velha, ler
   * todos os títulos da pessoa. Por isso a empresa é conferida por fora.
   */
  async dosAlvos(tx: Tx, { organizacaoId, alvos, chaves }: BuscaDeParcelas): Promise<ParcelaAConciliar[][]> {
    const comAsChaves = Prisma.sql`AND ${CHAVE} = ANY(${chaves}::text[])`;
    const linhas = await tx.$queryRaw<unknown[]>`
      WITH achadas AS MATERIALIZED (
        SELECT a.alvo, l.id, l.titulo_id FROM ${tabelaDos(alvos)}
         CROSS JOIN LATERAL (${queAceitamBaixa(organizacaoId, comAsChaves)}) l)
      SELECT x.alvo, pa.id, pa.numero, ${DA_CONDICAO}, pa.data_programada::text AS data_programada,
             jsonb_build_object('id', t.id, 'tipo', t.tipo, 'descricao', t.descricao,
                                'documentoNumero', t.documento_numero) AS titulo,
             jsonb_build_object('id', p.id, 'nome', p.nome, 'documento', p.documento) AS pessoa
        FROM achadas x
       CROSS JOIN LATERAL (SELECT * FROM parcelas WHERE id = x.id OFFSET 0) pa
       CROSS JOIN LATERAL (SELECT * FROM titulos WHERE id = x.titulo_id OFFSET 0) t
       CROSS JOIN LATERAL (SELECT * FROM pessoas WHERE id = t.pessoa_id OFFSET 0) p
       WHERE pa.organizacao_id = ${organizacaoId}::uuid AND t.organizacao_id = ${organizacaoId}::uuid
         AND p.organizacao_id = ${organizacaoId}::uuid`;
    const porAlvo = alvos.map((): ParcelaAConciliar[] => []);
    for (const linha of Lidas.parse(linhas)) porAlvo[linha.alvo]?.push(parcelaDe(linha));
    return porAlvo;
  }
}
