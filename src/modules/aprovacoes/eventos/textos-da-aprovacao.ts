/**
 * O que muda, no texto dos avisos de pendência e de falta de aprovador, conforme o que se aprova.
 * `alvo`: o `ContextoDoAviso.alvo`.
 */
export interface TextosDaAprovacao {
  /** Título do aviso a quem pode decidir. */
  readonly pendente: (alvo: string) => string;
  /** Título do aviso de nível sem quem aprove. */
  readonly semAprovador: (alvo: string) => string;
  /** O que para no nível sem quem aprove. */
  readonly oQuePara: string;
  readonly oQueFazer: string;
}

export const TEXTOS_DO_TITULO: TextosDaAprovacao = {
  pendente: (alvo) => `Título ${alvo} aguarda a sua aprovação`,
  semAprovador: (alvo) => `Falta quem aprove o título ${alvo}`,
  oQuePara: 'O título',
  oQueFazer:
    'Ajuste a equipe, ou mude a regra de aprovação e a reaplique ao título. ' +
    'Sem isso, a aprovação não termina.',
};

/** O título está aberto: reaplicar a regra responderia 409, e a parcela pode ser paga sem o excesso. */
export const TEXTOS_DO_EXCESSO: TextosDaAprovacao = {
  pendente: (alvo) => `Pedido de excesso de multa e juros da ${alvo} aguarda a sua aprovação`,
  semAprovador: (alvo) => `Falta quem aprove o excesso de multa e juros da ${alvo}`,
  oQuePara: 'O pedido',
  oQueFazer:
    'Ajuste a equipe, ou corrija a regra e peça de novo; ' +
    'a parcela segue aceitando pagamento dentro do limite.',
};
