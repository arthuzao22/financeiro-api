import type { Ator } from '../../../domain/permissoes/ator.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { PagamentoPretendido, PedidoDeBaixa } from './pedido-de-baixa.js';

/** Quanto se paga ou recebe de uma parcela e quanto disso é encargo ou foi abatido. */
export interface ParcelaDoPedido {
  readonly parcelaId: string;
  readonly valorPago: Dinheiro;
  readonly multa: Dinheiro;
  readonly juros: Dinheiro;
  readonly desconto: Dinheiro;
}

export interface TituloDoPedido {
  readonly tituloId: string;
  /** A que o cliente leu. */
  readonly versao: number;
  /** Uma ou mais, sem repetir. */
  readonly parcelas: readonly ParcelaDoPedido[];
}

/** Um movimento na conta que paga ou recebe parcelas de um ou mais títulos. */
export interface PagamentoDeTitulos {
  readonly ator: Ator;
  readonly contaId: string;
  readonly dataEfetiva: DataDeNegocio;
  /** Um ou mais, na ordem do corpo, sem repetir: quem valida o corpo garante. */
  readonly titulos: readonly TituloDoPedido[];
  /** Uma para o pedido inteiro. Só é exigida do desconto acima do sugerido, ao receber (D89). */
  readonly justificativa?: string | undefined;
}

/** O que o `NucleoDaBaixa` grava, venha de que rota vier. */
export interface PedidoDeBaixas extends PagamentoDeTitulos {
  readonly origem: OrigemRequisicao;
  /** A `Idempotency-Key` do cliente; o livro grava a derivada. */
  readonly chave: string;
  readonly descricao?: string | undefined;
  readonly comprovanteArquivoId?: string | undefined;
}

export const parcelasDoPedido = ({ titulos }: PagamentoDeTitulos): readonly ParcelaDoPedido[] =>
  titulos.flatMap(({ parcelas }) => parcelas);

/** O pagamento de uma parcela na forma do de várias. */
export function comoPagamentoDeTitulos({ ator, tituloId, entrada }: PagamentoPretendido): PagamentoDeTitulos {
  const { versao, contaId, dataEfetiva, parcelaId, valorPago, multa, juros, desconto } = entrada;
  const parcelas = [{ parcelaId, valorPago, multa, juros, desconto }];
  return { ator, contaId, dataEfetiva, titulos: [{ tituloId, versao, parcelas }] };
}

export function comoPedidoDeBaixas(pedido: PedidoDeBaixa): PedidoDeBaixas {
  const { origem, chave, entrada } = pedido;
  const { descricao, comprovanteArquivoId, justificativa } = entrada;
  const doPedido = { origem, chave, descricao, comprovanteArquivoId, justificativa };
  return { ...comoPagamentoDeTitulos(pedido), ...doPedido };
}
