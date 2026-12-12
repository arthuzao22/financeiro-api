import { AppError, type DetalhesErro } from './app-error.js';
import { StatusHttp } from '../http/status-http.js';

/** Corrida ou estado alterado por outra requisição. O cliente deve reler e tentar de novo. */
export class ErroConflito extends AppError {
  readonly status = StatusHttp.CONFLITO;

  constructor(codigo: string, detalhes: DetalhesErro = {}) {
    super(codigo, 'O recurso foi alterado por outra operação.', detalhes);
  }
}
