import { AppError } from './app-error.js';
import { StatusHttp } from '../http/status-http.js';

/** Sem sessão válida, credenciais erradas ou token vencido. */
export class ErroNaoAutenticado extends AppError {
  readonly status = StatusHttp.NAO_AUTENTICADO;

  constructor(codigo = 'nao_autenticado') {
    super(codigo, 'Autenticação necessária.');
  }
}
