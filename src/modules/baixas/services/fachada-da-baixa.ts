import type { OpcoesDeTransacao, Tx } from '../../../infra/db/banco.js';
import type { MovimentacaoGravada } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { BaixasAConferir } from './itens-da-baixa.js';
import type { PedidoDeBaixas } from './pedido-de-baixas.js';
import type { RecusasDaBaixa } from './recusas-da-baixa.js';

/** O pedido com os títulos travados e o dia da empresa. */
export type BaixasEmCurso = BaixasAConferir<PedidoDeBaixas>;

/** O que a resposta da baixa mostra da movimentação. */
export type MovimentacaoDaBaixa = Pick<
  MovimentacaoGravada,
  'id' | 'contaId' | 'dataEfetiva' | 'valor' | 'descricao' | 'alocacoes'
>;

/** A baixa como está no livro, gravada agora ou quando a chave veio pela primeira vez. */
export interface BaixasGravadas {
  /** As alocações na ordem do corpo. */
  readonly movimentacao: MovimentacaoDaBaixa;
  /** Os ids dos títulos que avisam (D79). */
  readonly cadastrosAlterados: ReadonlySet<string>;
}

/**
 * O que muda entre as rotas que baixam; travas, conferências e gravação são do `NucleoDaBaixa`. `Relido` é o
 * que a resposta lê dos títulos depois de gravar.
 */
export interface FachadaDaBaixa<Relido, Resposta> {
  /** O `operationId` da rota: entra na chave do livro, então mudar faz uma repetição baixar de novo. */
  readonly operacao: string;
  readonly transacao: OpcoesDeTransacao;
  readonly recusas: RecusasDaBaixa;
  /** O texto no livro quando o pedido não traz o seu. Tem de sair igual na repetição. */
  descricaoPadrao(emCurso: BaixasEmCurso): string;
  /** Os títulos de agora, na mesma transação. */
  reler(tx: Tx, emCurso: BaixasEmCurso): Promise<Relido>;
  paraDto(gravadas: BaixasGravadas, relido: Relido): Resposta;
}
