import type { AtorDaTransicao } from '../estados/tipos.js';

/** Estornar uma avulsa pede a permissão de quem movimenta, além das da rota (D84 a). */
export const PERMISSOES_DO_ESTORNO_DE_AVULSA = [
  'baixas.estornar',
  'titulos.ver',
  'bancario.movimentar',
] as const;

/** O que o painel pode oferecer para uma transferência, tarifa, rendimento ou ajuste. */
export const ACOES_DA_AVULSA_NO_PAINEL = ['estornar'] as const;
export type AcaoDaAvulsaNoPainel = (typeof ACOES_DA_AVULSA_NO_PAINEL)[number];

/** `acoesPermitidas` da avulsa: `estornar` com as três permissões, só na que ainda vale (D84 a, k). */
export function acoesDaAvulsa(
  { estornada }: { readonly estornada: boolean },
  ator: AtorDaTransicao,
): AcaoDaAvulsaNoPainel[] {
  const podeEstornar = PERMISSOES_DO_ESTORNO_DE_AVULSA.every((permissao) => ator.pode(permissao));
  const permitidas = { estornar: podeEstornar && !estornada };
  return ACOES_DA_AVULSA_NO_PAINEL.filter((acao) => permitidas[acao]);
}
