import type { AtorDaTransicao } from '../estados/tipos.js';
import { maquinaDoTitulo, type StatusDoTitulo } from './titulo.maquina.js';

/** O que o painel pode oferecer para o título (anexos e nota fiscal entram na S4.8). */
export const ACOES_DO_TITULO_NO_PAINEL = ['editar', 'reenviar', 'cancelar'] as const;
export type AcaoDoTituloNoPainel = (typeof ACOES_DO_TITULO_NO_PAINEL)[number];

/** Estados em que o título aceita edição (o mesmo critério de `titulo_aceita_edicao` no banco). */
const EDITAVEIS: readonly StatusDoTitulo[] = ['aguardando_aprovacao', 'aberto', 'rejeitado'];

export interface SituacaoDoTitulo {
  readonly status: StatusDoTitulo;
  /** Alguma parcela tem principal baixado. */
  readonly temBaixas: boolean;
}

/** O status aceita edição (D54 b); a outra metade do critério é não ter baixa. */
export function statusAceitaEdicao(status: StatusDoTitulo): boolean {
  return EDITAVEIS.includes(status);
}

function podeEditar(situacao: SituacaoDoTitulo, ator: AtorDaTransicao): boolean {
  return ator.pode('titulos.editar') && statusAceitaEdicao(situacao.status) && !situacao.temBaixas;
}

/**
 * `acoesPermitidas` do título: `editar` com `titulos.editar`, em estado editável e sem baixa;
 * `reenviar` e `cancelar` pela `maquinaDoTitulo` (origem painel, com a permissão e o guard).
 */
export function acoesDoTitulo(situacao: SituacaoDoTitulo, ator: AtorDaTransicao): AcaoDoTituloNoPainel[] {
  const daMaquina: ReadonlySet<string> = new Set(
    maquinaDoTitulo.acoesPermitidas({
      estado: situacao.status,
      contexto: { temBaixas: situacao.temBaixas },
      ator,
      origem: 'painel',
    }),
  );
  const editar = podeEditar(situacao, ator);
  return ACOES_DO_TITULO_NO_PAINEL.filter((acao) => (acao === 'editar' ? editar : daMaquina.has(acao)));
}
