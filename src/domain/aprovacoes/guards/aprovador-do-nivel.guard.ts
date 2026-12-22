import type { Guard } from '../../estados/tipos.js';
import type { ContextoDaDecisao } from '../solicitacao-em-decisao.js';

/** Só decide quem está no nível atual; admin fora do nível não fura a alçada. */
export class AprovadorDoNivelGuard implements Guard<ContextoDaDecisao> {
  readonly codigo = 'aprovador_fora_do_nivel';

  permite(contexto: ContextoDaDecisao): boolean {
    return contexto.nivel.inclui(contexto.aprovador);
  }
}
