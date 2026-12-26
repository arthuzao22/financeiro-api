import { z } from 'zod';
import {
  SENTIDOS,
  TIPOS_DE_MOVIMENTACAO,
  type Movimentacao,
  type Sentido,
  type TipoDeMovimentacao,
} from '../../../domain/baixas/movimentacao.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { AlocacaoNaParcela } from './alocacoes.repository.js';
import { recusandoSaldoForaDoLimite } from './saldo-fora-do-limite.js';

/** Uma linha do livro lançada por uma pessoa (`origem = manual`). */
interface NovaLinha extends Movimentacao {
  readonly id: string;
  readonly organizacaoId: string;
  readonly descricao: string;
  /** Já derivada (`chaveDerivada`): única na empresa. */
  readonly chaveIdempotencia: string;
  readonly criadoPor: string;
}

export interface NovaMovimentacao extends NovaLinha {
  readonly tipo: 'pagamento' | 'recebimento';
}

/** A correção da original: mesma conta e valor, sentido inverso (RN-04). */
export interface NovoEstorno extends NovaLinha {
  readonly tipo: 'estorno';
  readonly estornoDeId: string;
}

export interface ChaveNoLivro {
  readonly organizacaoId: string;
  readonly chaveIdempotencia: string;
}

export interface IdNoLivro {
  readonly organizacaoId: string;
  readonly id: string;
}

/** Como está no livro: para comparar com o pedido que repete a chave e para estornar. */
export interface MovimentacaoGravada {
  readonly id: string;
  readonly tipo: TipoDeMovimentacao;
  readonly sentido: Sentido;
  readonly contaId: string;
  readonly dataEfetiva: DataDeNegocio;
  readonly valor: Dinheiro;
  readonly descricao: string;
  /** A original, só no estorno. */
  readonly estornoDeId: string | null;
  /** O estorno desta, ou `null`. */
  readonly estornoId: string | null;
  /** Por parcela; vazia no que não é baixa. */
  readonly alocacoes: readonly AlocacaoNaParcela[];
}

const LinhaDaMovimentacao = z.object({
  id: z.uuid(),
  tipo: z.enum(TIPOS_DE_MOVIMENTACAO),
  sentido: z.enum(SENTIDOS),
  conta_id: z.uuid(),
  data_efetiva: z.string(),
  valor: z.string(),
  descricao: z.string(),
  estorno_de_id: z.uuid().nullable(),
  estorno_id: z.uuid().nullable(),
});
type LinhaDaMovimentacao = z.infer<typeof LinhaDaMovimentacao>;

const LinhaDaAlocacao = z.object({
  parcela_id: z.uuid(),
  principal: z.string(),
  multa: z.string(),
  juros: z.string(),
  desconto: z.string(),
});

function alocacaoDe(linha: z.infer<typeof LinhaDaAlocacao>): AlocacaoNaParcela {
  return {
    parcelaId: linha.parcela_id,
    principal: Dinheiro.deTexto(linha.principal),
    multa: Dinheiro.deTexto(linha.multa),
    juros: Dinheiro.deTexto(linha.juros),
    desconto: Dinheiro.deTexto(linha.desconto),
  };
}

function movimentacaoDe(
  linha: LinhaDaMovimentacao,
  alocacoes: readonly AlocacaoNaParcela[],
): MovimentacaoGravada {
  return {
    id: linha.id,
    tipo: linha.tipo,
    sentido: linha.sentido,
    contaId: linha.conta_id,
    dataEfetiva: DataDeNegocio.deTexto(linha.data_efetiva),
    valor: Dinheiro.deTexto(linha.valor),
    descricao: linha.descricao,
    estornoDeId: linha.estorno_de_id,
    estornoId: linha.estorno_id,
    alocacoes,
  };
}

/**
 * O livro (`movimentacoes`), sempre em `comTenant`. Só insere e lê: a linha não muda (RN-04). `created_at` é do
 * banco (o GRANT não deixa enviar) e o saldo da conta é somado pelo gatilho `movimentacoes_lancar`.
 */
export class MovimentacoesRepository {
  /** Saldo que não cabe em `numeric(15,2)` → 422 `saldo_fora_do_limite`. */
  async inserir(tx: Tx, nova: NovaMovimentacao): Promise<void> {
    await this.inserirLinha(tx, nova, null);
  }

  /**
   * Sem alocação: chega às parcelas pela original. O segundo estorno da mesma viola
   * `movimentacoes_estorno_de_uk`; o saldo que não cabe é recusado como em `inserir`.
   */
  async inserirEstorno(tx: Tx, novo: NovoEstorno): Promise<void> {
    await this.inserirLinha(tx, novo, novo.estornoDeId);
  }

  /**
   * A movimentação já gravada com a chave, ou `null`. A chave do livro não vence, e a da requisição vence em
   * 48 h: quem acha compara com o pedido, porque a mesma chave pode voltar com outro conteúdo.
   */
  async buscarPorChave(tx: Tx, chave: ChaveNoLivro): Promise<MovimentacaoGravada | null> {
    const { organizacaoId, chaveIdempotencia } = chave;
    return this.buscar(tx, organizacaoId, Prisma.sql`m.chave_idempotencia = ${chaveIdempotencia}`);
  }

  /** `null` se não é desta empresa. Sem trava: `estornoId` só é definitivo com os títulos dela travados. */
  async buscarPorId(tx: Tx, { organizacaoId, id }: IdNoLivro): Promise<MovimentacaoGravada | null> {
    return this.buscar(tx, organizacaoId, Prisma.sql`m.id = ${id}::uuid`);
  }

  private async inserirLinha(tx: Tx, nova: NovaLinha, estornoDeId: string | null): Promise<void> {
    await recusandoSaldoForaDoLimite(
      async () => tx.$executeRaw`
        INSERT INTO movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao,
                                   estorno_de_id, origem, chave_idempotencia, criado_por)
        VALUES (${nova.id}::uuid, ${nova.organizacaoId}::uuid, ${nova.contaId}::uuid,
                ${nova.dataEfetiva.paraTexto()}::date, ${nova.valor.paraDecimal()}::numeric, ${nova.sentido},
                ${nova.tipo}, ${nova.descricao}, ${estornoDeId}::uuid, 'manual', ${nova.chaveIdempotencia},
                ${nova.criadoPor}::uuid)`,
    );
  }

  /** `qual` identifica no máximo uma na empresa. */
  private async buscar(tx: Tx, organizacaoId: string, qual: Prisma.Sql): Promise<MovimentacaoGravada | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT m.id, m.tipo, m.sentido, m.conta_id, m.data_efetiva::text AS data_efetiva,
             m.valor::text AS valor, m.descricao, m.estorno_de_id, e.id AS estorno_id
        FROM movimentacoes m
        LEFT JOIN movimentacoes e ON e.organizacao_id = m.organizacao_id AND e.estorno_de_id = m.id
       WHERE m.organizacao_id = ${organizacaoId}::uuid AND ${qual}`;
    const [linha] = z.array(LinhaDaMovimentacao).parse(linhas);
    if (linha === undefined) return null;
    return movimentacaoDe(linha, await this.alocacoesDe(tx, organizacaoId, linha.id));
  }

  private async alocacoesDe(tx: Tx, organizacaoId: string, id: string): Promise<AlocacaoNaParcela[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT parcela_id, principal::text AS principal, multa::text AS multa, juros::text AS juros,
             desconto::text AS desconto
        FROM movimentacao_alocacoes
       WHERE organizacao_id = ${organizacaoId}::uuid AND movimentacao_id = ${id}::uuid
       ORDER BY parcela_id`;
    return z.array(LinhaDaAlocacao).parse(linhas).map(alocacaoDe);
  }
}
