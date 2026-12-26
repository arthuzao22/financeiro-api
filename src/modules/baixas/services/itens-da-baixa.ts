import { Baixa } from '../../../domain/baixas/baixa.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { ErroConflito, ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { ParcelaParaBaixa, TituloParaBaixa } from '../../titulos/services/titulo-sob-baixa.service.js';
import { exigirDescontoJustificado } from './justificativa-do-desconto.js';
import type { PagamentoDeTitulos, ParcelaDoPedido, TituloDoPedido } from './pedido-de-baixas.js';
import { aceitosDe, avaliar, type RecusaDoItem, recusasDe } from './recusas-da-baixa.js';
import { exigirTituloQueAceitaBaixa, parcelaDevida } from './titulo-que-aceita-baixa.js';

/** O pedido com os títulos dele já travados. */
export interface BaixasAConferir<P extends PagamentoDeTitulos = PagamentoDeTitulos> {
  readonly pedido: P;
  /** Por id. O que a trava não devolveu não existe na empresa. */
  readonly travados: ReadonlyMap<string, TituloParaBaixa>;
  readonly hoje: DataDeNegocio;
}

export interface BaixaConferida {
  readonly parcela: ParcelaParaBaixa;
  readonly baixa: Baixa;
}

export interface TituloConferido {
  readonly titulo: TituloParaBaixa;
  /** Todas as não canceladas. */
  readonly parcelas: readonly ParcelaParaBaixa[];
  /** As do pedido, na ordem do corpo. */
  readonly baixas: readonly BaixaConferida[];
}

/** O título que passou nas próprias conferências, com o que o pedido quer dele. */
export interface TituloAceito {
  readonly titulo: TituloParaBaixa;
  readonly item: TituloDoPedido;
}

/** Com alguma recusa, `conferidos` não vale nada: a baixa inteira cai. */
export interface ItensConferidos {
  readonly recusas: readonly RecusaDoItem[];
  readonly conferidos: readonly TituloConferido[];
}

export function tituloTravado({ travados }: BaixasAConferir, { tituloId }: TituloDoPedido): TituloParaBaixa {
  const titulo = travados.get(tituloId);
  if (titulo === undefined) throw new ErroNaoEncontrado('Título');
  return titulo;
}

/** A primeira recusa; quem tem uma própria logo depois dela, como o pedido de excesso, a chama antes. */
export function exigirVersaoLida(lida: number, { versao }: Pick<TituloParaBaixa, 'versao'>): void {
  if (versao !== lida) throw new ErroConflito('estado_alterado', { versao });
}

/** Inexistente ou de outra empresa (404) → versão → aprovação e estado. */
export function aceitarTitulo(aConferir: BaixasAConferir, item: TituloDoPedido): TituloAceito {
  const titulo = tituloTravado(aConferir, item);
  exigirVersaoLida(item.versao, titulo);
  exigirTituloQueAceitaBaixa(titulo, aConferir.pedido.ator);
  return { titulo, item };
}

/** Cada parcela do pedido: ela (404, liquidada) → `Baixa.registrar` → justificativa do desconto (D89). */
export function conferirParcelas(
  { pedido, hoje }: BaixasAConferir,
  { titulo, item }: TituloAceito,
  parcelas: readonly ParcelaParaBaixa[],
): ItensConferidos {
  const registrar = ({ parcelaId, valorPago, ...encargos }: ParcelaDoPedido): BaixaConferida => {
    const parcela = parcelaDevida(parcelas, parcelaId);
    const pagamento = { valorPago, encargos, data: pedido.dataEfetiva };
    const baixa = Baixa.registrar(parcela, pagamento, hoje);
    exigirDescontoJustificado({ tipo: titulo.tipo, parcela }, baixa, pedido.justificativa);
    return { parcela, baixa };
  };
  const { tituloId } = item;
  const avaliadas = item.parcelas.map((daParcela) =>
    avaliar({ tituloId, parcelaId: daParcela.parcelaId }, () => registrar(daParcela)),
  );
  const conferido = { titulo, parcelas, baixas: aceitosDe(avaliadas) };
  return { recusas: recusasDe(avaliadas), conferidos: [conferido] };
}
