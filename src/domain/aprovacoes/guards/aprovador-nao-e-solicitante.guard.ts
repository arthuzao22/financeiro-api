import type { Guard } from '../../estados/tipos.js';
import type { ContextoDaDecisao } from '../solicitacao-em-decisao.js';

/** D73, D74 d: quem pediu o excesso de multa e juros desde a última decisão da parcela também não decide. */
export class AprovadorNaoESolicitanteGuard implements Guard<ContextoDaDecisao> {
  readonly codigo = 'aprovador_e_solicitante';

  permite(contexto: ContextoDaDecisao): boolean {
    return !contexto.solicitacao.solicitantesIds.includes(contexto.aprovador.usuarioId);
  }
}
