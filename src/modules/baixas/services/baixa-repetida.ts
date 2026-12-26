import { valorPagoDa } from '../../../domain/baixas/baixa.js';
import { somarValores } from '../../../domain/valores/somar-valores.js';
import type { MovimentacaoGravada } from '../../movimentacoes/services/livro-da-baixa.service.js';
import { parcelasDoPedido, type ParcelaDoPedido, type PedidoDeBaixas } from './pedido-de-baixas.js';

type AlocacaoGravada = MovimentacaoGravada['alocacoes'][number];

const mesmoPagamento = (gravada: AlocacaoGravada, pedida: ParcelaDoPedido): boolean =>
  valorPagoDa(gravada).igual(pedida.valorPago) &&
  gravada.multa.igual(pedida.multa) &&
  gravada.juros.igual(pedida.juros) &&
  gravada.desconto.igual(pedida.desconto);

function mesmaMovimentacao(
  gravada: MovimentacaoGravada,
  { pedido, descricaoPadrao }: PedidoRepetido,
): boolean {
  const total = somarValores(parcelasDoPedido(pedido).map(({ valorPago }) => valorPago));
  return (
    gravada.contaId === pedido.contaId &&
    gravada.dataEfetiva.igual(pedido.dataEfetiva) &&
    gravada.valor.igual(total) &&
    gravada.descricao === (pedido.descricao ?? descricaoPadrao)
  );
}

/** O pedido que voltou com a chave e a descrição que vale quando ele não traz a sua. */
export interface PedidoRepetido {
  readonly pedido: PedidoDeBaixas;
  readonly descricaoPadrao: string;
}

/**
 * A baixa que a chave já gravou, com as alocações na ordem do pedido, se é a mesma dele; `null` = a chave
 * voltou com outro conteúdo. As parcelas são comparadas como conjunto. A `versao` fica fora de propósito: ela
 * subiu com a própria baixa, e quem relê o título antes de repetir manda a nova.
 */
export function baixaRepetida(
  gravada: MovimentacaoGravada,
  repetido: PedidoRepetido,
): MovimentacaoGravada | null {
  if (!mesmaMovimentacao(gravada, repetido)) return null;
  const pedidas = parcelasDoPedido(repetido.pedido);
  const porParcela = new Map(gravada.alocacoes.map((alocacao) => [alocacao.parcelaId, alocacao]));
  const alocacoes = pedidas.flatMap((pedida) => {
    const alocacao = porParcela.get(pedida.parcelaId);
    return alocacao !== undefined && mesmoPagamento(alocacao, pedida) ? [alocacao] : [];
  });
  const todas = alocacoes.length === pedidas.length && new Set(alocacoes).size === porParcela.size;
  return todas ? { ...gravada, alocacoes } : null;
}
