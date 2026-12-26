import { nomeNoAviso } from '../../../shared/texto/nome-no-aviso.js';
import {
  idsDoAviso,
  type AvisoDeAprovacao,
  type AvisoPronto,
  type ContextoDoAviso,
} from './aviso-de-aprovacao.js';

export const TIPO_REAPLICADA = 'aprovacao_reaplicada';

const CORPO =
  'A aprovação recomeçou do primeiro nível, com a regra como está agora. Se você não esperava isso, confira o histórico de aprovação do título.';

/**
 * A regra foi reaplicada ao título (D65 f): aviso de controle para os outros administradores que veem
 * títulos, também o suspenso (suspendê-lo por um instante esconderia o fato). Conta o que já aconteceu:
 * sai mesmo que a solicitação não esteja mais pendente.
 */
export class AvisoDeReaplicacao implements AvisoDeAprovacao {
  montar(contexto: ContextoDoAviso): AvisoPronto | null {
    const { gatilho, administradores, titulo, solicitacaoId } = contexto;
    if (gatilho.motivo !== 'reaplicacao') return null;
    const outros = administradores.filter(
      ({ usuarioId, veriaSeReativado }) => veriaSeReativado && usuarioId !== gatilho.autorId,
    );
    return {
      usuarioIds: outros.map(({ usuarioId }) => usuarioId),
      aviso: {
        tipo: TIPO_REAPLICADA,
        titulo: `Regra de aprovação reaplicada ao título ${nomeNoAviso(titulo.descricao)}`,
        corpo: CORPO,
        dados: idsDoAviso(contexto),
        chave: solicitacaoId,
      },
    };
  }
}
