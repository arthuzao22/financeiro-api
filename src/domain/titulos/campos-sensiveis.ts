import type { PlanoDeEdicao, TituloEmEdicao } from './edicao-do-titulo.js';

/** O que muda quanto, quando ou a quem se paga: editar um destes refaz a aprovação (RN-10, D60 a). */
export const CAMPOS_SENSIVEIS = [
  'pessoa',
  'valor',
  'vencimento',
  'rateio',
  'encargos',
  'linhaDigitavel',
] as const;
export type CampoSensivel = (typeof CAMPOS_SENSIVEIS)[number];

/** Parcela que entra ou sai muda quanto sai e em que data, mesmo com valores iguais (D54 c). */
const parcelasTrocadas = (plano: PlanoDeEdicao): boolean =>
  plano.novas.length > 0 || plano.canceladas.length > 0;

const MUDOU: Readonly<Record<CampoSensivel, (atual: TituloEmEdicao, plano: PlanoDeEdicao) => boolean>> = {
  pessoa: (_atual, plano) => plano.pessoaTrocada,
  valor: (atual, plano) =>
    !plano.valorTotal.igual(atual.valorTotal) ||
    parcelasTrocadas(plano) ||
    plano.mantidas.some((mantida) => mantida.mudouValor),
  vencimento: (_atual, plano) =>
    parcelasTrocadas(plano) || plano.mantidas.some((mantida) => mantida.mudouVencimento),
  rateio: (_atual, plano) => plano.rateio !== null,
  encargos: (_atual, plano) => plano.encargosMudaram,
  linhaDigitavel: (_atual, plano) => plano.linha.mudou,
};

/**
 * Os campos sensíveis que a edição altera, na ordem de `CAMPOS_SENSIVEIS`; vazia = edição não
 * sensível. Descrição, documento, competência, conta prevista e renumeração não contam. Rateio só
 * reordenado conta (D54 k: o resto pode trocar de categoria).
 */
export function camposSensiveisAlterados(
  atual: TituloEmEdicao,
  plano: PlanoDeEdicao,
): readonly CampoSensivel[] {
  return CAMPOS_SENSIVEIS.filter((campo) => MUDOU[campo](atual, plano));
}
