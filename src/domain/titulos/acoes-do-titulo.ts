import type { AtorDaTransicao } from '../estados/tipos.js';
import { maquinaDoTitulo, type StatusDoTitulo } from './titulo.maquina.js';

/**
 * O que o painel pode oferecer para o título. `anexar` vale também para desvincular um anexo; no comprovante
 * de baixa, os dois exigem também `baixas.registrar` (D78 c). `registrar_nota_fiscal` vale para registrar ou
 * corrigir a nota (S4.8, D58 k). `reaplicar_aprovacao` pede o id e a versão da solicitação, que vêm do
 * histórico.
 */
export const ACOES_DO_TITULO_NO_PAINEL = [
  'editar',
  'reenviar',
  'cancelar',
  'anexar',
  'registrar_nota_fiscal',
  'reaplicar_aprovacao',
] as const;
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

/**
 * D58 (g): anexos e nota fiscal em qualquer estado menos cancelado (liquidado inclusive; RN-05:
 * cancelado é final).
 */
export function aceitaDocumentos(status: StatusDoTitulo): boolean {
  return status !== 'cancelado';
}

/** O que cada ação fora da máquina exige; as demais vêm da `maquinaDoTitulo`. */
type Criterio = (situacao: SituacaoDoTitulo, ator: AtorDaTransicao) => boolean;

const FORA_DA_MAQUINA: Readonly<Partial<Record<AcaoDoTituloNoPainel, Criterio>>> = {
  editar: (situacao, ator) =>
    ator.pode('titulos.editar') && statusAceitaEdicao(situacao.status) && !situacao.temBaixas,
  anexar: (situacao, ator) => ator.pode('titulos.editar') && aceitaDocumentos(situacao.status),
  registrar_nota_fiscal: (situacao, ator) =>
    ator.pode('fiscal.registrar') && aceitaDocumentos(situacao.status),
  reaplicar_aprovacao: (situacao, ator) =>
    ator.pode('aprovacoes.configurar') && situacao.status === 'aguardando_aprovacao',
};

/**
 * `acoesPermitidas` do título: `editar` com `titulos.editar`, em estado editável e sem baixa;
 * `reenviar` e `cancelar` pela `maquinaDoTitulo` (origem painel, com a permissão e o guard);
 * `anexar` com `titulos.editar` e `registrar_nota_fiscal` com `fiscal.registrar` (que só vale com o
 * módulo `fiscal` ativo), os dois em título não cancelado; `reaplicar_aprovacao` com
 * `aprovacoes.configurar` (com o módulo `aprovacoes`), só aguardando aprovação (S5.5d).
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
  return ACOES_DO_TITULO_NO_PAINEL.filter((acao) => {
    const criterio = FORA_DA_MAQUINA[acao];
    return criterio === undefined ? daMaquina.has(acao) : criterio(situacao, ator);
  });
}
