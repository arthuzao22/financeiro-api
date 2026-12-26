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

export interface DestinoDoRateio {
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
}

const LinhasDoRateio = z.array(z.object({ categoria_id: z.uuid(), centro_custo_id: z.uuid().nullable() }));

const LinhasDoTitulo = z.array(
  z.object({
    id: z.uuid(),
    tipo: z.enum(TIPOS_DO_TITULO),
    status: z.enum(STATUS_DO_TITULO),
    descricao: z.string(),
    aprovado_em: z.date().nullable(),
    versao: z.number().int(),
  }),
);

const LinhasDoCadastro = z.array(z.object({ mudaram: z.boolean() }));

const LinhaDaParcela = z.object({
  id: z.uuid(),
  status: z.enum(STATUS_DA_PARCELA),
  valor: z.string(),
  valor_baixado: z.string(),
  vencimento: z.string(),
  multa_pct: z.string(),
  juros_mes_pct: z.string(),
  desconto_valor: z.string(),
  desconto_ate: z.string().nullable(),
  versao: z.number().int(),
});

function parcelaDe(linha: z.infer<typeof LinhaDaParcela>): ParcelaParaBaixa {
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

const SEM_TRAVA = Prisma.empty;
const TRAVA_DO_TITULO = Prisma.sql`FOR NO KEY UPDATE`;
const TRAVA_DAS_PARCELAS = Prisma.sql`FOR UPDATE`;

/**
 * O título e as parcelas como a baixa precisa. `travar*`, para baixar, na ordem global (título → parcelas →
 * contas): `valor_baixado` lido sem a trava pode ser de antes de outra baixa. `ler*`, para a prévia, é a
 * mesma consulta sem a trava, num retrato só.
 */
export class TituloParaBaixaRepository {
  /** `FOR NO KEY UPDATE`, a fila de edições, agendamentos e baixas; `null` se não é desta empresa. */
  async travarTitulo(tx: Tx, chave: ChaveDoTitulo): Promise<TituloParaBaixa | null> {
    return this.buscarTitulo(tx, chave, TRAVA_DO_TITULO);
  }

  /** Sem esperar quem o travou; `null` se não é desta empresa. */
  async lerTitulo(tx: Tx, chave: ChaveDoTitulo): Promise<TituloParaBaixa | null> {
    return this.buscarTitulo(tx, chave, SEM_TRAVA);
  }

  /**
   * D79. Comando separado, depois de travar ou ler o título: um JOIN na trava devolveria a pessoa de antes da
   * espera. A pessoa não é travada (inverteria a ordem global): a troca confirmada depois desta
   * leitura não aparece.
   */
  async dadosDePagamentoMudaram(tx: Tx, chave: ChaveDoTitulo): Promise<boolean> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT ${DADOS_DE_PAGAMENTO_MUDARAM} AS mudaram
        FROM titulos t
        JOIN pessoas p ON p.organizacao_id = t.organizacao_id AND p.id = t.pessoa_id
       WHERE t.organizacao_id = ${chave.organizacaoId}::uuid AND t.id = ${chave.id}::uuid`;
    const [linha] = LinhasDoCadastro.parse(linhas);
    if (linha === undefined) throw new Error('Título já lido não encontrado na mesma transação.');
    return linha.mudaram;
  }

  /** As não canceladas, `FOR UPDATE` por id, inclusive as já liquidadas. */
  async travarParcelas(tx: Tx, titulo: ChaveDoTitulo): Promise<ParcelaParaBaixa[]> {
    return this.buscarParcelas(tx, titulo, TRAVA_DAS_PARCELAS);
  }

  /** As mesmas, sem esperar quem as travou. No mesmo retrato do título (`retratoUnico`). */
  async lerParcelas(tx: Tx, titulo: ChaveDoTitulo): Promise<ParcelaParaBaixa[]> {
    return this.buscarParcelas(tx, titulo, SEM_TRAVA);
  }

  /** Categoria e centro de cada linha do rateio. Só muda com o título travado. */
  async destinosDoRateio(tx: Tx, titulo: ChaveDoTitulo): Promise<DestinoDoRateio[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT categoria_id, centro_custo_id FROM titulo_rateios
       WHERE organizacao_id = ${titulo.organizacaoId}::uuid AND titulo_id = ${titulo.id}::uuid
       ORDER BY id`;
    return LinhasDoRateio.parse(linhas).map((linha) => ({
      categoriaId: linha.categoria_id,
      centroDeCustoId: linha.centro_custo_id,
    }));
  }

  private async buscarTitulo(
    tx: Tx,
    chave: ChaveDoTitulo,
    trava: Prisma.Sql,
  ): Promise<TituloParaBaixa | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, tipo, status, descricao, aprovado_em, versao FROM titulos
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND id = ${chave.id}::uuid
         ${trava}`;
    const [linha] = LinhasDoTitulo.parse(linhas);
    if (linha === undefined) return null;
    const { aprovado_em: aprovadoEm, ...titulo } = linha;
    return { ...titulo, aprovadoEm };
  }

  private async buscarParcelas(
    tx: Tx,
    titulo: ChaveDoTitulo,
    trava: Prisma.Sql,
  ): Promise<ParcelaParaBaixa[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, status, valor::text AS valor, valor_baixado::text AS valor_baixado,
             vencimento::text AS vencimento, multa_pct::text AS multa_pct, juros_mes_pct::text AS juros_mes_pct,
             desconto_valor::text AS desconto_valor, desconto_ate::text AS desconto_ate, versao
        FROM parcelas
       WHERE organizacao_id = ${titulo.organizacaoId}::uuid AND titulo_id = ${titulo.id}::uuid
         AND status <> 'cancelada'
       ORDER BY id
         ${trava}`;
    return z.array(LinhaDaParcela).parse(linhas).map(parcelaDe);
  }
}
