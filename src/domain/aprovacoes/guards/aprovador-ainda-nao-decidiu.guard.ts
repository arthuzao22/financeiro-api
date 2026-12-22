import type { Guard } from '../../estados/tipos.js';
import type { ContextoDaDecisao } from '../solicitacao-em-decisao.js';

/** RN-08: uma decisão por pessoa na solicitação, no mesmo nível ou em outro. */
export class AprovadorAindaNaoDecidiuGuard implements Guard<ContextoDaDecisao> {
  readonly codigo = 'aprovador_ja_decidiu';

  permite(contexto: ContextoDaDecisao): boolean {
    const { solicitacao, aprovador } = contexto;
    return solicitacao.decisoes.every((decisao) => decisao.usuarioId !== aprovador.usuarioId);
  }
}
