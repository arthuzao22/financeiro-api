import type { AtorDaTransicao } from '../estados/tipos.js';
import type { Permissao } from '../permissoes/catalogo.js';
import type { TipoDeMovimentacao } from './movimentacao.js';

/** Estornar qualquer movimentação pede as da rota (D83 n). */
export const PERMISSOES_DO_ESTORNO_DE_BAIXA = ['baixas.estornar', 'titulos.ver'] as const;

/** Estornar uma avulsa pede a permissão de quem movimenta, além das da rota (D84 a). */
export const PERMISSOES_DO_ESTORNO_DE_AVULSA = [
  ...PERMISSOES_DO_ESTORNO_DE_BAIXA,
  'bancario.movimentar',
] as const;

/** O que o painel pode oferecer para uma transferência, tarifa, rendimento ou ajuste. */
export const ACOES_DA_AVULSA_NO_PAINEL = ['estornar'] as const;
export type AcaoDaAvulsaNoPainel = (typeof ACOES_DA_AVULSA_NO_PAINEL)[number];

/** O que o painel pode oferecer para uma linha qualquer do livro. */
export const ACOES_DA_MOVIMENTACAO_NO_PAINEL = ['estornar'] as const;
export type AcaoDaMovimentacaoNoPainel = (typeof ACOES_DA_MOVIMENTACAO_NO_PAINEL)[number];

interface Situacao {
  readonly estornada: boolean;
  /** Em conciliação ativa (D83 k). Na transferência, vale se qualquer das duas pernas estiver: o estorno é das duas. */
  readonly conciliada: boolean;
}

/** Nem estornada nem conciliada: a conciliada se desconcilia antes (D83 k). */
const estaLivre = ({ estornada, conciliada }: Situacao): boolean => !estornada && !conciliada;

const podeEstornar = (permissoes: readonly Permissao[], ator: AtorDaTransicao): boolean =>
  permissoes.every((permissao) => ator.pode(permissao));

/** Só a livre, com `baixas.estornar` e `titulos.ver` (D83 n). */
export const podeEstornarBaixa = (situacao: Situacao, ator: AtorDaTransicao): boolean =>
  estaLivre(situacao) && podeEstornar(PERMISSOES_DO_ESTORNO_DE_BAIXA, ator);

/** `acoesPermitidas` da avulsa: `estornar` com as três permissões, só na livre (D84 a, k). */
export function acoesDaAvulsa(situacao: Situacao, ator: AtorDaTransicao): AcaoDaAvulsaNoPainel[] {
  const permitidas = { estornar: estaLivre(situacao) && podeEstornar(PERMISSOES_DO_ESTORNO_DE_AVULSA, ator) };
  return ACOES_DA_AVULSA_NO_PAINEL.filter((acao) => permitidas[acao]);
}

type AcoesPorSituacao = (situacao: Situacao, ator: AtorDaTransicao) => AcaoDaMovimentacaoNoPainel[];

const daBaixa: AcoesPorSituacao = (situacao, ator) => (podeEstornarBaixa(situacao, ator) ? ['estornar'] : []);
const nenhuma: AcoesPorSituacao = () => [];

/** O estorno não se estorna (RN-04); o intragrupo o `Estorno.de` recusa (S9). */
const ACOES_POR_TIPO: Readonly<Record<TipoDeMovimentacao, AcoesPorSituacao>> = {
  pagamento: daBaixa,
  recebimento: daBaixa,
  transferencia: acoesDaAvulsa,
  tarifa: acoesDaAvulsa,
  rendimento: acoesDaAvulsa,
  ajuste_saldo: acoesDaAvulsa,
  estorno: nenhuma,
  intragrupo: nenhuma,
};

/** `acoesPermitidas` de uma linha do livro (D85 m). A conta inativa não tira a ação: o POST a recusa. */
export const acoesDaMovimentacao = (
  { tipo, estornada, conciliada }: Situacao & { readonly tipo: TipoDeMovimentacao },
  ator: AtorDaTransicao,
): AcaoDaMovimentacaoNoPainel[] => ACOES_POR_TIPO[tipo]({ estornada, conciliada }, ator);
