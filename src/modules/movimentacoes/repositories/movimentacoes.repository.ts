import { z } from 'zod';
import type { OrigemDaAvulsa, TipoDeAvulsa } from '../../../domain/baixas/avulsa.js';
import {
  SENTIDOS,
  TIPOS_DE_MOVIMENTACAO,
  type Movimentacao,
  type OrigemDaMovimentacao,
  type Sentido,
  type TipoDeMovimentacao,
} from '../../../domain/baixas/movimentacao.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { AlocacaoNaParcela } from './alocacoes.repository.js';
import { recusandoSaldoForaDoLimite } from './saldo-fora-do-limite.js';

/** Uma linha nova do livro. */
interface NovaLinha extends Movimentacao {
  readonly id: string;
  readonly organizacaoId: string;
  readonly descricao: string;
  readonly origem: OrigemDaMovimentacao;
  /** Já derivada (`chaveDerivada`): única na empresa. */
  readonly chaveIdempotencia: string;
  readonly criadoPor: string;
}

export interface NovaMovimentacao extends NovaLinha {
  readonly tipo: 'pagamento' | 'recebimento';
  /** A dos títulos que ela paga, guardada como estava no dia (D87): o banco confere na alocação. */
  readonly pessoaId: string;
}

/** Tarifa, rendimento ou ajuste: uma conta só, sem par. */
export interface NovaAvulsa extends NovaLinha {
  readonly tipo: TipoDeAvulsa;
  readonly origem: OrigemDaAvulsa;
}

/** Uma das duas linhas da transferência; o gatilho `movimentacoes_par` confere a outra no COMMIT. */
export interface NovaPerna extends NovaLinha {
  readonly tipo: 'transferencia';
  /** O mesmo nas duas. */
  readonly parId: string;
}

/** A correção da original: mesma conta e valor, sentido inverso (RN-04). */
export interface NovoEstorno extends NovaLinha {
  readonly tipo: 'estorno';
  readonly estornoDeId: string;
  /** A da original, mesmo que o título já seja de outra (D87); `null` se ela não é baixa. */
  readonly pessoaId: string | null;
  /** Só no estorno de transferência: novo, e o mesmo nas duas pernas. */
  readonly parId?: string | null;
}

/** O que liga a linha a outra do livro e à pessoa. */
interface Ligacoes {
  readonly pessoaId: string | null;
  readonly estornoDeId: string | null;
  readonly parId: string | null;
}

const SEM_LIGACOES: Ligacoes = { pessoaId: null, estornoDeId: null, parId: null };

export interface ChaveNoLivro {
  readonly organizacaoId: string;
  readonly chaveIdempotencia: string;
}

export interface IdNoLivro {
  readonly organizacaoId: string;
  readonly id: string;
}

export interface ParNoLivro {
  readonly organizacaoId: string;
  readonly parId: string;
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
  /** A da época da baixa, também no estorno dela (D87); `null` no resto. */
  readonly pessoaId: string | null;
  /** A original, só no estorno. */
  readonly estornoDeId: string | null;
  /** O estorno desta, ou `null`. */
  readonly estornoId: string | null;
  /** O comum às duas pernas de uma transferência ou do estorno dela; `null` no resto. */
  readonly parId: string | null;
  /** Por parcela; vazia no que não é baixa. */
  readonly alocacoes: readonly AlocacaoNaParcela[];
}

/** As duas linhas de um par: a saída e a entrada. */
export type ParGravado = readonly [saida: MovimentacaoGravada, entrada: MovimentacaoGravada];

const LinhaDaMovimentacao = z.object({
  id: z.uuid(),
  tipo: z.enum(TIPOS_DE_MOVIMENTACAO),
  sentido: z.enum(SENTIDOS),
  conta_id: z.uuid(),
  data_efetiva: z.string(),
  valor: z.string(),
  descricao: z.string(),
  pessoa_id: z.uuid().nullable(),
  estorno_de_id: z.uuid().nullable(),
  estorno_id: z.uuid().nullable(),
  par_id: z.uuid().nullable(),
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
    pessoaId: linha.pessoa_id,
    estornoDeId: linha.estorno_de_id,
    estornoId: linha.estorno_id,
    parId: linha.par_id,
    alocacoes,
  };
}

/**
 * O livro (`movimentacoes`), sempre em `comTenant`. Só insere e lê: a linha não muda (RN-04). `created_at` é
 * do banco (o GRANT não deixa enviar) e o saldo da conta é somado pelo gatilho `movimentacoes_lancar`.
 */
export class MovimentacoesRepository {
  /** Saldo que não cabe em `numeric(15,2)` → 422 `saldo_fora_do_limite`. */
  async inserir(tx: Tx, nova: NovaMovimentacao): Promise<void> {
    await this.inserirLinha(tx, nova, { ...SEM_LIGACOES, pessoaId: nova.pessoaId });
  }

  /** Sem pessoa; o saldo que não cabe é recusado como em `inserir`. */
  async inserirAvulsa(tx: Tx, nova: NovaAvulsa): Promise<void> {
    await this.inserirLinha(tx, nova, SEM_LIGACOES);
  }

  /** Uma perna por vez, na mesma transação; o saldo que não cabe é recusado como em `inserir`. */
  async inserirPerna(tx: Tx, nova: NovaPerna): Promise<void> {
    await this.inserirLinha(tx, nova, { ...SEM_LIGACOES, parId: nova.parId });
  }

  /**
   * Sem alocação: chega às parcelas pela original. O segundo estorno da mesma viola
   * `movimentacoes_estorno_de_uk`; o saldo que não cabe é recusado como em `inserir`.
   */
  async inserirEstorno(tx: Tx, novo: NovoEstorno): Promise<void> {
    const { pessoaId, estornoDeId, parId = null } = novo;
    await this.inserirLinha(tx, novo, { pessoaId, estornoDeId, parId });
  }

  /**
   * A movimentação já gravada com a chave, ou `null`. A chave do livro não vence, e a da requisição vence em
   * 48 h: quem acha compara com o pedido, porque a mesma chave pode voltar com outro conteúdo.
   */
  async buscarPorChave(tx: Tx, chave: ChaveNoLivro): Promise<MovimentacaoGravada | null> {
    const { organizacaoId, chaveIdempotencia } = chave;
    return this.buscar(tx, organizacaoId, Prisma.sql`m.chave_idempotencia = ${chaveIdempotencia}`);
  }

  /**
   * `null` se não é desta empresa. Sem trava: `estornoId` só é definitivo lido depois de travar os títulos
   * dela ou, na avulsa, a conta.
   */
  async buscarPorId(tx: Tx, { organizacaoId, id }: IdNoLivro): Promise<MovimentacaoGravada | null> {
    return this.buscar(tx, organizacaoId, Prisma.sql`m.id = ${id}::uuid`);
  }

  /** As duas pernas, cada uma com o próprio estorno. Par incompleto não passa do COMMIT: é defeito nosso. */
  async buscarPar(tx: Tx, { organizacaoId, parId }: ParNoLivro): Promise<ParGravado> {
    const linhas = await this.lerLinhas(tx, organizacaoId, Prisma.sql`m.par_id = ${parId}::uuid`);
    const saida = linhas.find(({ sentido }) => sentido === 'saida');
    const entrada = linhas.find(({ sentido }) => sentido === 'entrada');
    if (saida === undefined || entrada === undefined) throw new Error(`Par ${parId} sem as duas pernas.`);
    return [movimentacaoDe(saida, []), movimentacaoDe(entrada, [])];
  }

  private async inserirLinha(tx: Tx, nova: NovaLinha, ligacoes: Ligacoes): Promise<void> {
    const { pessoaId, estornoDeId, parId } = ligacoes;
    await recusandoSaldoForaDoLimite(
      async () => tx.$executeRaw`
        INSERT INTO movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo,
                                   descricao, pessoa_id, estorno_de_id, par_id, origem, chave_idempotencia, criado_por)
        VALUES (${nova.id}::uuid, ${nova.organizacaoId}::uuid, ${nova.contaId}::uuid,
                ${nova.dataEfetiva.paraTexto()}::date, ${nova.valor.paraDecimal()}::numeric, ${nova.sentido},
                ${nova.tipo}, ${nova.descricao}, ${pessoaId}::uuid, ${estornoDeId}::uuid, ${parId}::uuid,
                ${nova.origem}, ${nova.chaveIdempotencia}, ${nova.criadoPor}::uuid)`,
    );
  }

  /** `qual` identifica no máximo uma na empresa. */
  private async buscar(tx: Tx, organizacaoId: string, qual: Prisma.Sql): Promise<MovimentacaoGravada | null> {
    const [linha] = await this.lerLinhas(tx, organizacaoId, qual);
    if (linha === undefined) return null;
    return movimentacaoDe(linha, await this.alocacoesDe(tx, organizacaoId, linha.id));
  }

  private async lerLinhas(tx: Tx, organizacaoId: string, quais: Prisma.Sql): Promise<LinhaDaMovimentacao[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT m.id, m.tipo, m.sentido, m.conta_id, m.data_efetiva::text AS data_efetiva,
             m.valor::text AS valor, m.descricao, m.pessoa_id, m.estorno_de_id, m.par_id, e.id AS estorno_id
        FROM movimentacoes m
        LEFT JOIN movimentacoes e ON e.organizacao_id = m.organizacao_id AND e.estorno_de_id = m.id
       WHERE m.organizacao_id = ${organizacaoId}::uuid AND ${quais}`;
    return z.array(LinhaDaMovimentacao).parse(linhas);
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
