import { z } from 'zod';
import { STATUS_DA_PARCELA, type StatusDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import { RegraDeEncargos, type ParcelaDosEncargos } from '../../../domain/titulos/regra-de-encargos.js';
import type { PrincipalDaParcela } from '../../../domain/titulos/situacao-da-parcela.js';
import {
  STATUS_DO_TITULO,
  TIPOS_DO_TITULO,
  type StatusDoTitulo,
  type TipoDoTitulo,
} from '../../../domain/titulos/titulo.maquina.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Percentual } from '../../../domain/valores/percentual.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { DADOS_DE_PAGAMENTO_MUDARAM } from './cadastro-alterado.sql.js';
import type { ChaveDoTitulo } from './titulos.repository.js';

export interface TituloParaBaixa {
  readonly id: string;
  readonly tipo: TipoDoTitulo;
  readonly status: StatusDoTitulo;
  readonly descricao: string;
  readonly pessoaId: string;
  /** Preenchido = vale a tolerância da D69; nulo = o limite da D75. */
  readonly aprovadoEm: Date | null;
  readonly versao: number;
}

export interface ParcelaParaBaixa extends PrincipalDaParcela, ParcelaDosEncargos {
  readonly id: string;
  readonly status: StatusDaParcela;
  readonly encargos: RegraDeEncargos;
  readonly versao: number;
}

/** A parcela pelo id, em qualquer estado, para mostrar o que o estorno deixou. */
export interface SituacaoDaParcela extends PrincipalDaParcela {
  readonly id: string;
  readonly tituloId: string;
  readonly status: StatusDaParcela;
}

export interface DestinoDoRateio {
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
}

/** Os títulos de uma empresa, em qualquer ordem. */
export interface ChavesDeTitulos {
  readonly organizacaoId: string;
  readonly ids: readonly string[];
}

/** As parcelas de uma empresa, em qualquer ordem. */
export interface ChavesDeParcelas {
  readonly organizacaoId: string;
  readonly ids: readonly string[];
}

/** Id do título → as parcelas não canceladas dele, por id; todo título pedido vem. */
export type ParcelasPorTitulo = ReadonlyMap<string, readonly ParcelaParaBaixa[]>;

/** Id do título → as linhas do rateio dele; todo título pedido vem. */
export type RateiosPorTitulo = ReadonlyMap<string, readonly DestinoDoRateio[]>;

const LinhasDoRateio = z.array(
  z.object({ titulo_id: z.uuid(), categoria_id: z.uuid(), centro_custo_id: z.uuid().nullable() }),
);

const LinhasDoTitulo = z.array(
  z.object({
    id: z.uuid(),
    tipo: z.enum(TIPOS_DO_TITULO),
    status: z.enum(STATUS_DO_TITULO),
    descricao: z.string(),
    pessoa_id: z.uuid(),
    aprovado_em: z.date().nullable(),
    versao: z.number().int(),
  }),
);

const LinhasDoCadastro = z.array(z.object({ id: z.uuid(), mudaram: z.boolean() }));

const LinhasDosDonos = z.array(z.object({ id: z.uuid(), titulo_id: z.uuid() }));

const LinhasDasSituacoes = z.array(
  z.object({
    id: z.uuid(),
    titulo_id: z.uuid(),
    status: z.enum(STATUS_DA_PARCELA),
    valor: z.string(),
    valor_baixado: z.string(),
  }),
);

const LinhasDasParcelas = z.array(
  z.object({
    id: z.uuid(),
    titulo_id: z.uuid(),
    status: z.enum(STATUS_DA_PARCELA),
    valor: z.string(),
    valor_baixado: z.string(),
    vencimento: z.string(),
    multa_pct: z.string(),
    juros_mes_pct: z.string(),
    desconto_valor: z.string(),
    desconto_ate: z.string().nullable(),
    versao: z.number().int(),
  }),
);
type LinhaDaParcela = z.infer<typeof LinhasDasParcelas>[number];

function parcelaDe(linha: LinhaDaParcela): ParcelaParaBaixa {
  return {
    id: linha.id,
    status: linha.status,
    valor: Dinheiro.deTexto(linha.valor),
    valorBaixado: Dinheiro.deTexto(linha.valor_baixado),
    vencimento: DataDeNegocio.deTexto(linha.vencimento),
    encargos: RegraDeEncargos.de({
      multa: Percentual.deTexto(linha.multa_pct),
      jurosAoMes: Percentual.deTexto(linha.juros_mes_pct),
      desconto: Dinheiro.deTexto(linha.desconto_valor),
      descontoAte: linha.desconto_ate === null ? null : DataDeNegocio.deTexto(linha.desconto_ate),
    }),
    versao: linha.versao,
  };
}

const destinoDe = (linha: z.infer<typeof LinhasDoRateio>[number]): DestinoDoRateio => ({
  categoriaId: linha.categoria_id,
  centroDeCustoId: linha.centro_custo_id,
});

/** Título pedido com o id escrito de outro jeito (maiúsculas) é erro, nunca um título sem linhas. */
function porTitulo<L extends { readonly titulo_id: string }, T>(
  ids: readonly string[],
  linhas: readonly L[],
  de: (linha: L) => T,
): ReadonlyMap<string, readonly T[]> {
  const grupos = new Map<string, T[]>(ids.map((id) => [id, []]));
  for (const linha of linhas) {
    const grupo = grupos.get(linha.titulo_id);
    if (grupo === undefined) throw new Error('Linha de um título que não foi pedido.');
    grupo.push(de(linha));
  }
  return grupos;
}

const SEM_TRAVA = Prisma.empty;
const TRAVA_DO_TITULO = Prisma.sql`FOR NO KEY UPDATE`;
const TRAVA_DAS_PARCELAS = Prisma.sql`FOR UPDATE`;

/**
 * O título e as parcelas como a baixa precisa. `travar*`, para baixar, na ordem global (título → parcelas →
 * contas): `valor_baixado` lido sem a trava pode ser de antes de outra baixa. Vários de uma vez, sempre por
 * id: dois lotes com os mesmos títulos em outra ordem esperam em fila, sem impasse. `ler*`, para a prévia, é
 * a mesma consulta sem a trava, num retrato só.
 */
export class TituloParaBaixaRepository {
  /** `FOR NO KEY UPDATE` por id, a fila de edições, agendamentos e baixas. O de outra empresa não vem. */
  async travarTitulos(tx: Tx, chaves: ChavesDeTitulos): Promise<TituloParaBaixa[]> {
    return this.buscarTitulos(tx, chaves, TRAVA_DO_TITULO);
  }

  /** Sem esperar quem o travou; `null` se não é desta empresa. */
  async lerTitulo(tx: Tx, chave: ChaveDoTitulo): Promise<TituloParaBaixa | null> {
    const { organizacaoId, id } = chave;
    const [titulo = null] = await this.lerTitulos(tx, { organizacaoId, ids: [id] });
    return titulo;
  }

  /** Vários, por id, sem trava. O de outra empresa não vem. */
  async lerTitulos(tx: Tx, chaves: ChavesDeTitulos): Promise<TituloParaBaixa[]> {
    return this.buscarTitulos(tx, chaves, SEM_TRAVA);
  }

  /**
   * D79: dos títulos dados, os que tiveram os dados de pagamento da pessoa mudados. Comando separado,
   * depois de travar ou ler os títulos: um JOIN na trava devolveria a pessoa de antes da espera. A pessoa
   * não é travada (inverteria a ordem global): a troca confirmada depois desta leitura não aparece.
   */
  async comDadosDePagamentoMudados(tx: Tx, chaves: ChavesDeTitulos): Promise<ReadonlySet<string>> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT t.id, ${DADOS_DE_PAGAMENTO_MUDARAM} AS mudaram
        FROM titulos t
        JOIN pessoas p ON p.organizacao_id = t.organizacao_id AND p.id = t.pessoa_id
       WHERE t.organizacao_id = ${chaves.organizacaoId}::uuid AND t.id = ANY(${[...chaves.ids]}::uuid[])`;
    const lidos = LinhasDoCadastro.parse(linhas);
    if (lidos.length !== new Set(chaves.ids).size) {
      throw new Error('Título já lido não encontrado na mesma transação.');
    }
    return new Set(lidos.filter(({ mudaram }) => mudaram).map(({ id }) => id));
  }

  /** As não canceladas dos títulos, `FOR UPDATE` por id, liquidadas inclusive. Trave os títulos antes. */
  async travarParcelas(tx: Tx, titulos: ChavesDeTitulos): Promise<ParcelasPorTitulo> {
    return porTitulo(titulos.ids, await this.buscarParcelas(tx, titulos, TRAVA_DAS_PARCELAS), parcelaDe);
  }

  /** As mesmas, de um título só, sem esperar quem as travou. No mesmo retrato do título (`retratoUnico`). */
  async lerParcelas(tx: Tx, titulo: ChaveDoTitulo): Promise<ParcelaParaBaixa[]> {
    const { organizacaoId, id } = titulo;
    return (await this.buscarParcelas(tx, { organizacaoId, ids: [id] }, SEM_TRAVA)).map(parcelaDe);
  }

  /** Id da parcela → o título dela, em qualquer estado; a de outra empresa não vem. */
  async titulosDasParcelas(tx: Tx, parcelas: ChavesDeParcelas): Promise<ReadonlyMap<string, string>> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, titulo_id FROM parcelas
       WHERE organizacao_id = ${parcelas.organizacaoId}::uuid AND id = ANY(${[...parcelas.ids]}::uuid[])`;
    return new Map(LinhasDosDonos.parse(linhas).map((linha) => [linha.id, linha.titulo_id]));
  }

  /**
   * Por id, sem trava, canceladas inclusive: a repetição do estorno pode vir depois de uma edição que as
   * cancelou. A de outra empresa não vem.
   */
  async situacoesDasParcelas(tx: Tx, parcelas: ChavesDeParcelas): Promise<SituacaoDaParcela[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, titulo_id, status, valor::text AS valor, valor_baixado::text AS valor_baixado
        FROM parcelas
       WHERE organizacao_id = ${parcelas.organizacaoId}::uuid AND id = ANY(${[...parcelas.ids]}::uuid[])
       ORDER BY id`;
    return LinhasDasSituacoes.parse(linhas).map(({ id, status, ...linha }) => ({
      id,
      tituloId: linha.titulo_id,
      status,
      valor: Dinheiro.deTexto(linha.valor),
      valorBaixado: Dinheiro.deTexto(linha.valor_baixado),
    }));
  }

  /** Categoria e centro de cada linha do rateio. Só muda com o título travado. */
  async destinosDosRateios(tx: Tx, titulos: ChavesDeTitulos): Promise<RateiosPorTitulo> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT titulo_id, categoria_id, centro_custo_id FROM titulo_rateios
       WHERE organizacao_id = ${titulos.organizacaoId}::uuid AND titulo_id = ANY(${[...titulos.ids]}::uuid[])
       ORDER BY id`;
    return porTitulo(titulos.ids, LinhasDoRateio.parse(linhas), destinoDe);
  }

  private async buscarTitulos(
    tx: Tx,
    chaves: ChavesDeTitulos,
    trava: Prisma.Sql,
  ): Promise<TituloParaBaixa[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, tipo, status, descricao, pessoa_id, aprovado_em, versao FROM titulos
       WHERE organizacao_id = ${chaves.organizacaoId}::uuid AND id = ANY(${[...chaves.ids]}::uuid[])
       ORDER BY id
         ${trava}`;
    return LinhasDoTitulo.parse(linhas).map(
      ({ pessoa_id: pessoaId, aprovado_em: aprovadoEm, ...titulo }) => ({ ...titulo, pessoaId, aprovadoEm }),
    );
  }

  private async buscarParcelas(
    tx: Tx,
    titulos: ChavesDeTitulos,
    trava: Prisma.Sql,
  ): Promise<LinhaDaParcela[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, titulo_id, status, valor::text AS valor, valor_baixado::text AS valor_baixado,
             vencimento::text AS vencimento, multa_pct::text AS multa_pct, juros_mes_pct::text AS juros_mes_pct,
             desconto_valor::text AS desconto_valor, desconto_ate::text AS desconto_ate, versao
        FROM parcelas
       WHERE organizacao_id = ${titulos.organizacaoId}::uuid AND titulo_id = ANY(${[...titulos.ids]}::uuid[])
         AND status <> 'cancelada'
       ORDER BY id
         ${trava}`;
    return LinhasDasParcelas.parse(linhas);
  }
}
