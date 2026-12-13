import { AppError, type DetalhesErro } from './app-error.js';
import { StatusHttp } from '../http/status-http.js';

/** Um serviço necessário não respondeu (ex.: Valkey do rate limit do login). */
export class ErroIndisponivel extends AppError {
  readonly status = StatusHttp.INDISPONIVEL;

  constructor(codigo: string, detalhes: DetalhesErro = {}) {
    super(codigo, 'Serviço indisponível no momento.', detalhes);
  }
}
