import type { Guard } from '../../estados/tipos.js';
import type { ContextoDaDecisao } from '../solicitacao-em-decisao.js';

/** RN-08: quem criou o título não decide em nenhum nível (nem rejeita). */
export class AprovadorNaoECriadorGuard implements Guard<ContextoDaDecisao> {
  readonly codigo = 'aprovador_e_criador';

  permite(contexto: ContextoDaDecisao): boolean {
    return contexto.aprovador.usuarioId !== contexto.solicitacao.criadorId;
  }
}
