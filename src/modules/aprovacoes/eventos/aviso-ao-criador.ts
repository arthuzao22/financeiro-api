import {
  idsDoAviso,
  type AvisoDeAprovacao,
  type AvisoPronto,
  type ContextoDoAviso,
} from './aviso-de-aprovacao.js';
import { nomeNoAviso } from './texto-dos-avisos.js';

/** Como a aprovação terminou, para quem criou o título. */
export interface Desfecho {
  readonly tipo: string;
  readonly resultado: string;
  readonly corpo: string;
}

export const TITULO_APROVADO: Desfecho = {
  tipo: 'titulo_aprovado',
  resultado: 'foi aprovado',
  corpo: 'Todos os níveis de aprovação foram cumpridos.',
};

/** Sem a justificativa (D66 a): ela pode citar valor ou fornecedor, e está no histórico. */
export const TITULO_REJEITADO: Desfecho = {
  tipo: 'titulo_rejeitado',
  resultado: 'foi rejeitado',
  corpo: 'O motivo está no histórico de aprovação do título.',
};

/**
 * O fim da aprovação, para quem criou o título (D60 h, D66 a), se a pessoa ainda está ativa na empresa e vê
 * títulos. Conta o que já aconteceu: sai mesmo que o título tenha mudado depois.
 */
export class AvisoAoCriador implements AvisoDeAprovacao {
  constructor(private readonly desfecho: Desfecho) {}

  montar(contexto: ContextoDoAviso): AvisoPronto | null {
    const { criador, titulo, solicitacaoId } = contexto;
    if (criador?.podeVer !== true) return null;
    const { tipo, resultado, corpo } = this.desfecho;
    return {
      usuarioIds: [criador.usuarioId],
      aviso: {
        tipo,
        titulo: `Título ${nomeNoAviso(titulo.descricao)} ${resultado}`,
        corpo,
        dados: idsDoAviso(contexto),
        chave: solicitacaoId,
      },
    };
  }
}
