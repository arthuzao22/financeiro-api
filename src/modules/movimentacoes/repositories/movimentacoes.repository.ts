import { z } from 'zod';
import type { Alocacao } from '../../../domain/baixas/baixa.js';
import {
  TIPOS_DE_MOVIMENTACAO,
  type Movimentacao,
  type TipoDeMovimentacao,
} from '../../../domain/baixas/movimentacao.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { recusandoSaldoForaDoLimite } from './saldo-fora-do-limite.js';

/** Uma linha do livro lançada por uma pessoa (`origem = manual`): pagamento ou recebimento. */
export interface NovaMovimentacao extends Movimentacao {
  readonly id: string;
  readonly organizacaoId: string;
  readonly tipo: 'pagamento' | 'recebimento';
  readonly descricao: string;
  /** Já derivada (`chaveDerivada`): única na empresa. */
  readonly chaveIdempotencia: string;
  readonly criadoPor: string;
}

export interface ChaveNoLivro {
  readonly organizacaoId: string;
  readonly chaveIdempotencia: string;
}

export interface AlocacaoGravada extends Alocacao {
  readonly parcelaId: string;
}

/** O que a chave gravou, para comparar com o pedido que a repete. */
export interface MovimentacaoGravada {
  readonly id: string;
  readonly tipo: TipoDeMovimentacao;
  readonly contaId: string;
  readonly dataEfetiva: DataDeNegocio;
  readonly valor: Dinheiro;
  readonly descricao: string;
  /** Por parcela; vazia no que não é baixa. */
  readonly alocacoes: readonly AlocacaoGravada[];
}

const LinhaDaMovimentacao = z.object({
  id: z.uuid(),
  tipo: z.enum(TIPOS_DE_MOVIMENTACAO),
  conta_id: z.uuid(),
  data_efetiva: z.string(),
  valor: z.string(),
  descricao: z.string(),
});
const LinhaDaAlocacao = z.object({
  parcela_id: z.uuid(),
  principal: z.string(),
  multa: z.string(),
  juros: z.string(),
  desconto: z.string(),
});

function alocacaoDe(linha: z.infer<typeof LinhaDaAlocacao>): AlocacaoGravada {
  return {
    parcelaId: linha.parcela_id,
    principal: Dinheiro.deTexto(linha.principal),
    multa: Dinheiro.deTexto(linha.multa),
    juros: Dinheiro.deTexto(linha.juros),
    desconto: Dinheiro.deTexto(linha.desconto),
  };
}

/**
 * O livro (`movimentacoes`), sempre em `comTenant`. Só insere e lê: a linha não muda (RN-04). `created_at` é do
 * banco (o GRANT não deixa enviar) e o saldo da conta é somado pelo gatilho `movimentacoes_lancar`.
 */
export class MovimentacoesRepository {
  /** Saldo que não cabe em `numeric(15,2)` → 422 `saldo_fora_do_limite`. */
  async inserir(tx: Tx, nova: NovaMovimentacao): Promise<void> {
    await recusandoSaldoForaDoLimite(
      async () => tx.$executeRaw`
        INSERT INTO movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao,
                                   origem, chave_idempotencia, criado_por)
        VALUES (${nova.id}::uuid, ${nova.organizacaoId}::uuid, ${nova.contaId}::uuid,
                ${nova.dataEfetiva.paraTexto()}::date, ${nova.valor.paraDecimal()}::numeric, ${nova.sentido},
                ${nova.tipo}, ${nova.descricao}, 'manual', ${nova.chaveIdempotencia},
                ${nova.criadoPor}::uuid)`,
    );
  }

  /**
   * A movimentação já gravada com a chave, ou `null`. A chave do livro não vence, e a da requisição vence em
   * 48 h: quem acha compara com o pedido, porque a mesma chave pode voltar com outro conteúdo.
   */
  async buscarPorChave(tx: Tx, chave: ChaveNoLivro): Promise<MovimentacaoGravada | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, tipo, conta_id, data_efetiva::text AS data_efetiva, valor::text AS valor, descricao
        FROM movimentacoes
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND chave_idempotencia = ${chave.chaveIdempotencia}`;
    const [linha] = z.array(LinhaDaMovimentacao).parse(linhas);
    if (linha === undefined) return null;
    return {
      id: linha.id,
      tipo: linha.tipo,
      contaId: linha.conta_id,
      dataEfetiva: DataDeNegocio.deTexto(linha.data_efetiva),
      valor: Dinheiro.deTexto(linha.valor),
      descricao: linha.descricao,
      alocacoes: await this.alocacoesDe(tx, chave.organizacaoId, linha.id),
    };
  }

  private async alocacoesDe(tx: Tx, organizacaoId: string, id: string): Promise<AlocacaoGravada[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT parcela_id, principal::text AS principal, multa::text AS multa, juros::text AS juros,
             desconto::text AS desconto
        FROM movimentacao_alocacoes
       WHERE organizacao_id = ${organizacaoId}::uuid AND movimentacao_id = ${id}::uuid
       ORDER BY parcela_id`;
    return z.array(LinhaDaAlocacao).parse(linhas).map(alocacaoDe);
  }
}
