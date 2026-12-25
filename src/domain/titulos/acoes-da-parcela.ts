import type { AtorDaTransicao } from '../estados/tipos.js';
import type { StatusDaParcela } from './parcela.maquina.js';
import type { StatusDoTitulo } from './titulo.maquina.js';

/** O que o painel pode oferecer para a parcela. */
export const ACOES_DA_PARCELA_NO_PAINEL = ['agendar', 'baixar'] as const;
export type AcaoDaParcelaNoPainel = (typeof ACOES_DA_PARCELA_NO_PAINEL)[number];

/** D55 (b): as parcelas que ainda devem. */
const PARCELAS_QUE_DEVEM: readonly StatusDaParcela[] = ['aberta', 'parcial'];
/** D55 (b): títulos vivos e ainda não encerrados (baixa não impede: agendar é plano, não caixa). */
const TITULOS_AGENDAVEIS: readonly StatusDoTitulo[] = ['aguardando_aprovacao', 'aberto', 'rejeitado'];

export interface SituacaoDaParcela {
  readonly statusDaParcela: StatusDaParcela;
  readonly statusDoTitulo: StatusDoTitulo;
}

/** D55 (b): parcela aberta ou parcial de título aguardando aprovação, aberto ou rejeitado. */
export function parcelaAceitaAgendamento(situacao: SituacaoDaParcela): boolean {
  return (
    PARCELAS_QUE_DEVEM.includes(situacao.statusDaParcela) &&
    TITULOS_AGENDAVEIS.includes(situacao.statusDoTitulo)
  );
}

/**
 * RN-09, S6.4b e S6.5: parcela aberta ou parcial de título `aberto`, a pagar ou a receber: o que
 * `POST /titulos/:id/baixas` aceita.
 */
export function parcelaAceitaBaixa(situacao: SituacaoDaParcela): boolean {
  return situacao.statusDoTitulo === 'aberto' && PARCELAS_QUE_DEVEM.includes(situacao.statusDaParcela);
}

/**
 * `acoesPermitidas` da parcela: `agendar` com `titulos.editar` e parcela agendável (D55 j); `baixar` com
 * `baixas.registrar` e parcela que aceita baixa. As duas rotas também exigem `titulos.ver`, que quem lê a
 * parcela já tem.
 */
export function acoesDaParcela(situacao: SituacaoDaParcela, ator: AtorDaTransicao): AcaoDaParcelaNoPainel[] {
  const permitidas = {
    agendar: ator.pode('titulos.editar') && parcelaAceitaAgendamento(situacao),
    baixar: ator.pode('baixas.registrar') && parcelaAceitaBaixa(situacao),
  };
  return ACOES_DA_PARCELA_NO_PAINEL.filter((acao) => permitidas[acao]);
}
