import type { Guard } from '../../estados/tipos.js';
import type { ContextoDaDecisao } from '../solicitacao-em-decisao.js';

/** RN-08, D64 n: quem fez edição sensível desde a última aprovação também não decide, nem o que não foi o último. */
export class AprovadorNaoEEditorGuard implements Guard<ContextoDaDecisao> {
  readonly codigo = 'aprovador_e_editor';

  permite(contexto: ContextoDaDecisao): boolean {
    return !contexto.solicitacao.editoresSensiveisIds.includes(contexto.aprovador.usuarioId);
  }
}
