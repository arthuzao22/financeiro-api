import type { MotorDeAprovacao } from '../../../domain/aprovacoes/motor-de-aprovacao.js';
import {
  chaveDoNivel,
  idsDoAviso,
  type AvisoDeAprovacao,
  type AvisoPronto,
  type ContextoDoAviso,
} from './aviso-de-aprovacao.js';
import type { TextosDaAprovacao } from './textos-da-aprovacao.js';

/** O painel leva à central de aprovações: quem aprova pode não ter `titulos.ver`. */
export const TIPO_APROVACAO_PENDENTE = 'aprovacao_pendente';

/** Para quem pode decidir agora o nível atual (RN-08, RN-09), pelo próprio motor. */
export class AvisoPendente implements AvisoDeAprovacao {
  constructor(
    private readonly motor: Pick<MotorDeAprovacao, 'podeDecidir'>,
    private readonly textos: Pick<TextosDaAprovacao, 'pendente'>,
  ) {}

  montar(contexto: ContextoDoAviso): AvisoPronto | null {
    const { emDecisao, aprovadores } = contexto;
    if (emDecisao === null) return null;
    const { nivelAtual, niveis } = emDecisao;
    const podem = aprovadores.filter((aprovador) => this.motor.podeDecidir(emDecisao, aprovador));
    const nivel = String(nivelAtual);
    return {
      usuarioIds: podem.map((aprovador) => aprovador.usuarioId),
      aviso: {
        tipo: TIPO_APROVACAO_PENDENTE,
        titulo: this.textos.pendente(contexto.alvo),
        corpo: `A aprovação está no nível ${nivel} de ${String(niveis.length)}. Aprove ou rejeite na central de aprovações.`,
        dados: { ...idsDoAviso(contexto), nivel },
        chave: chaveDoNivel(contexto, nivelAtual),
      },
    };
  }
}
