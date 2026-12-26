import { podeEstornarBaixa } from '../baixas/acoes-da-movimentacao.js';
import type { AtorDaTransicao } from '../estados/tipos.js';
import { aceitaDocumentos } from './acoes-do-titulo.js';
import type { StatusDoTitulo } from './titulo.maquina.js';

/** O que o painel pode oferecer para uma baixa do título. `anexar_comprovante` vale também para tirar. */
export const ACOES_DA_BAIXA_NO_PAINEL = ['anexar_comprovante', 'estornar'] as const;
export type AcaoDaBaixaNoPainel = (typeof ACOES_DA_BAIXA_NO_PAINEL)[number];

export interface SituacaoDaBaixa {
  readonly statusDoTitulo: StatusDoTitulo;
  readonly estornada: boolean;
}

/**
 * `acoesPermitidas` da baixa (D78 b, c): `anexar_comprovante` com `titulos.editar` e `baixas.registrar`, em
 * título não cancelado. A baixa estornada também aceita: o comprovante é prova do que ocorreu.
 * `estornar` (D83 n) com `baixas.estornar` e `titulos.ver`, só na que ainda vale: desfaz a movimentação toda.
 */
export function acoesDaBaixa(
  { statusDoTitulo, estornada }: SituacaoDaBaixa,
  ator: AtorDaTransicao,
): AcaoDaBaixaNoPainel[] {
  const permitidas = {
    anexar_comprovante:
      ator.pode('titulos.editar') && ator.pode('baixas.registrar') && aceitaDocumentos(statusDoTitulo),
    estornar: podeEstornarBaixa({ estornada }, ator),
  };
  return ACOES_DA_BAIXA_NO_PAINEL.filter((acao) => permitidas[acao]);
}
