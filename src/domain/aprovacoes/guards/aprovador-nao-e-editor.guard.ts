import type { Guard } from '../../estados/tipos.js';
import type { ContextoDaDecisao } from '../solicitacao-em-decisao.js';

/** RN-08, D60 d: quem fez a última edição sensível também não decide. */
export class AprovadorNaoEEditorGuard implements Guard<ContextoDaDecisao> {
  readonly codigo = 'aprovador_e_editor';

  permite(contexto: ContextoDaDecisao): boolean {
    return contexto.aprovador.usuarioId !== contexto.solicitacao.editorSensivelId;
  }
}
