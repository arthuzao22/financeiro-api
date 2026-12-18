import type { AtorDaTransicao } from '../estados/tipos.js';
import type { StatusDaParcela } from './parcela.maquina.js';
import type { StatusDoTitulo } from './titulo.maquina.js';

/** O que o painel pode oferecer para a parcela (a S6 acrescenta `baixar`). */
export const ACOES_DA_PARCELA_NO_PAINEL = ['agendar'] as const;
export type AcaoDaParcelaNoPainel = (typeof ACOES_DA_PARCELA_NO_PAINEL)[number];

/** D55 (b): parcelas que ainda devem. */
const PARCELAS_AGENDAVEIS: readonly StatusDaParcela[] = ['aberta', 'parcial'];
/** D55 (b): títulos vivos e ainda não encerrados (baixa não impede: agendar é plano, não caixa). */
const TITULOS_AGENDAVEIS: readonly StatusDoTitulo[] = ['aguardando_aprovacao', 'aberto', 'rejeitado'];

export interface SituacaoDaParcela {
  readonly statusDaParcela: StatusDaParcela;
  readonly statusDoTitulo: StatusDoTitulo;
}

/** D55 (b): parcela aberta ou parcial de título aguardando aprovação, aberto ou rejeitado. */
export function parcelaAceitaAgendamento(situacao: SituacaoDaParcela): boolean {
  return (
    PARCELAS_AGENDAVEIS.includes(situacao.statusDaParcela) &&
    TITULOS_AGENDAVEIS.includes(situacao.statusDoTitulo)
  );
}

/** `acoesPermitidas` da parcela (D55 j): `agendar` com `titulos.editar` e parcela agendável. */
export function acoesDaParcela(situacao: SituacaoDaParcela, ator: AtorDaTransicao): AcaoDaParcelaNoPainel[] {
  const agendar = ator.pode('titulos.editar') && parcelaAceitaAgendamento(situacao);
  return agendar ? ['agendar'] : [];
}
