import type { MovimentacaoGravada } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { DadosDaBaixa } from '../mappers/baixa.mapper.js';
import type { EntradaRegistrarBaixa } from '../validators/registrar-baixa.validator.js';

function mesmosDados(gravada: DadosDaBaixa, pedida: EntradaRegistrarBaixa): boolean {
  const { multa, juros, desconto } = gravada.alocacao;
  return (
    gravada.parcelaId === pedida.parcelaId &&
    gravada.contaId === pedida.contaId &&
    gravada.dataEfetiva.igual(pedida.dataEfetiva) &&
    gravada.valorPago.igual(pedida.valorPago) &&
    multa.igual(pedida.multa) &&
    juros.igual(pedida.juros) &&
    desconto.igual(pedida.desconto)
  );
}

/** O pedido que voltou com a chave e a descrição do título, que vale quando ele não traz a sua. */
export interface PedidoRepetido {
  readonly entrada: EntradaRegistrarBaixa;
  readonly descricaoDoTitulo: string;
}

/**
 * A baixa que a chave já gravou, se é a mesma do pedido; `null` = a chave voltou com outro conteúdo. A `versao`
 * fica fora de propósito: ela subiu com a própria baixa, e quem relê o título antes de repetir manda a nova.
 */
export function baixaRepetida(
  gravada: MovimentacaoGravada,
  { entrada, descricaoDoTitulo }: PedidoRepetido,
): DadosDaBaixa | null {
  const [alocacao, ...outras] = gravada.alocacoes;
  if (alocacao === undefined || outras.length > 0) return null;
  if (gravada.descricao !== (entrada.descricao ?? descricaoDoTitulo)) return null;
  const { id, contaId, dataEfetiva, valor: valorPago } = gravada;
  const baixa = { id, parcelaId: alocacao.parcelaId, contaId, dataEfetiva, valorPago, alocacao };
  return mesmosDados(baixa, entrada) ? baixa : null;
}
