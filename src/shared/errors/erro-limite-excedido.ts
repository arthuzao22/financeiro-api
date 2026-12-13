import { AppError, type DetalhesErro } from './app-error.js';
import { StatusHttp } from '../http/status-http.js';

/** Rate limit (login por IP ou por e-mail). */
export class ErroLimiteExcedido extends AppError {
  readonly status = StatusHttp.LIMITE_EXCEDIDO;

  constructor(codigo = 'limite_excedido', detalhes: DetalhesErro = {}) {
    super(codigo, 'Muitas tentativas. Tente novamente mais tarde.', detalhes);
  }
}
