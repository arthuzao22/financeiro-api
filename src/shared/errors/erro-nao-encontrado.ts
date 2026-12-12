import { AppError } from './app-error.js';
import { StatusHttp } from '../http/status-http.js';

/** Também usado quando o recurso existe mas pertence a outro tenant: não revela existência. */
export class ErroNaoEncontrado extends AppError {
  readonly status = StatusHttp.NAO_ENCONTRADO;

  constructor(recurso: string, codigo = 'nao_encontrado') {
    super(codigo, `${recurso} não encontrado(a).`, { recurso });
  }
}
