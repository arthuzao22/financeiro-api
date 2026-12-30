import type { AtorDaTransicao } from '../estados/tipos.js';
import type { Permissao } from '../permissoes/catalogo.js';

/** Não é gravada: sai da anulação e da conciliação ativa da linha. */
export const SITUACOES_DA_LINHA = ['pendente', 'conciliada', 'anulada'] as const;
export type SituacaoDaLinha = (typeof SITUACOES_DA_LINHA)[number];

/** O que o painel pode oferecer para uma linha do extrato. */
export const ACOES_DA_LINHA = ['conciliar', 'criar_movimentacao'] as const;
export type AcaoDaLinha = (typeof ACOES_DA_LINHA)[number];

interface MarcasDaLinha {
  /** A importação dela foi desfeita. */
  readonly anulada: boolean;
  /** Está numa conciliação ativa. */
  readonly conciliada: boolean;
}

/** A anulada nunca está numa conciliação ativa: o banco recusa. */
export function situacaoDaLinha({ anulada, conciliada }: MarcasDaLinha): SituacaoDaLinha {
  if (anulada) return 'anulada';
  return conciliada ? 'conciliada' : 'pendente';
}

/** As mesmas das rotas: criar também concilia. */
const PERMISSOES_POR_ACAO: Readonly<Record<AcaoDaLinha, readonly Permissao[]>> = {
  conciliar: ['conciliacao.operar'],
  criar_movimentacao: ['conciliacao.operar', 'bancario.movimentar'],
};

/** `acoesPermitidas` da linha: só a pendente tem. A conta inativa não tira a ação: o POST a recusa (D85 m). */
export function acoesDaLinha(situacao: SituacaoDaLinha, ator: AtorDaTransicao): AcaoDaLinha[] {
  if (situacao !== 'pendente') return [];
  return ACOES_DA_LINHA.filter((acao) =>
    PERMISSOES_POR_ACAO[acao].every((permissao) => ator.pode(permissao)),
  );
}
