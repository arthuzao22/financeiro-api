import type { Guard } from '../estados/tipos.js';
import { AprovadorAindaNaoDecidiuGuard } from './guards/aprovador-ainda-nao-decidiu.guard.js';
import { AprovadorDoNivelGuard } from './guards/aprovador-do-nivel.guard.js';
import { AprovadorNaoECriadorGuard } from './guards/aprovador-nao-e-criador.guard.js';
import { AprovadorNaoEEditorGuard } from './guards/aprovador-nao-e-editor.guard.js';
import { AprovadorNaoESolicitanteGuard } from './guards/aprovador-nao-e-solicitante.guard.js';
import type { ContextoDaDecisao } from './solicitacao-em-decisao.js';

/** Segregação (RN-08, D60 d, D73), na ordem em que recusa, a mesma do banco: ela define o código que o cliente recebe. */
export const GUARDS_DA_DECISAO: readonly Guard<ContextoDaDecisao>[] = Object.freeze([
  new AprovadorNaoECriadorGuard(),
  new AprovadorNaoEEditorGuard(),
  new AprovadorNaoESolicitanteGuard(),
  new AprovadorDoNivelGuard(),
  new AprovadorAindaNaoDecidiuGuard(),
]);
