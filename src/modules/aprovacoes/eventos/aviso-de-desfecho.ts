import {
  idsDoAviso,
  type AvisoDeAprovacao,
  type AvisoPronto,
  type ContextoDoAviso,
} from './aviso-de-aprovacao.js';

/** Como a aprovação terminou, para quem espera por ela. */
export interface Desfecho {
  readonly tipo: string;
  /** Quem criou o título ou quem fez o último pedido de excesso. */
  readonly para: 'criador' | 'solicitante';
  /** Título do aviso; `alvo` é o do contexto. */
  readonly titulo: (alvo: string) => string;
  readonly corpo: string;
}

export const TITULO_APROVADO: Desfecho = {
  tipo: 'titulo_aprovado',
  para: 'criador',
  titulo: (alvo) => `Título ${alvo} foi aprovado`,
  corpo: 'Todos os níveis de aprovação foram cumpridos.',
};

/** Sem a justificativa (D66 a): ela pode citar valor ou fornecedor, e está no histórico. */
export const TITULO_REJEITADO: Desfecho = {
  tipo: 'titulo_rejeitado',
  para: 'criador',
  titulo: (alvo) => `Título ${alvo} foi rejeitado`,
  corpo: 'O motivo está no histórico de aprovação do título.',
};

export const EXCESSO_APROVADO: Desfecho = {
  tipo: 'excesso_aprovado',
  para: 'solicitante',
  titulo: (alvo) => `Pedido de excesso de multa e juros aprovado: ${alvo}`,
  corpo:
    'Todos os níveis de aprovação foram cumpridos. ' +
    'Refaça o pagamento da parcela com a multa e os juros aprovados.',
};

/** O mesmo aviso quando o teto caiu antes da entrega: pagar o valor aprovado seria recusado. */
export const EXCESSO_APROVADO_SEM_TETO: Desfecho = {
  ...EXCESSO_APROVADO,
  corpo:
    'O pedido foi aprovado, mas o título mudou depois e o valor aprovado não vale mais. ' +
    'Confira o título e, se preciso, peça de novo.',
};

/** Sem a justificativa, como no título. */
export const EXCESSO_REJEITADO: Desfecho = {
  tipo: 'excesso_rejeitado',
  para: 'solicitante',
  titulo: (alvo) => `Pedido de excesso de multa e juros rejeitado: ${alvo}`,
  corpo:
    'O motivo está no histórico de aprovação do título. ' +
    'A parcela segue aceitando pagamento dentro do limite.',
};

/**
 * O fim da aprovação, para quem criou o título (D60 h, D66 a) ou fez o último pedido de excesso, porque é
 * quem refaz a baixa (D76 a), se a pessoa ainda está ativa na empresa e vê títulos. Conta o que já
 * aconteceu: sai mesmo que o título tenha mudado depois.
 */
export class AvisoDeDesfecho implements AvisoDeAprovacao {
  constructor(private readonly desfecho: Desfecho) {}

  montar(contexto: ContextoDoAviso): AvisoPronto | null {
    const { tipo, para, titulo, corpo } = this.desfecho;
    const pessoa = contexto[para];
    if (pessoa?.podeVer !== true) return null;
    return {
      usuarioIds: [pessoa.usuarioId],
      aviso: {
        tipo,
        titulo: titulo(contexto.alvo),
        corpo,
        dados: idsDoAviso(contexto),
        chave: contexto.solicitacaoId,
      },
    };
  }
}
