import { AppError, type DetalhesErro } from './app-error.js';
import { StatusHttp } from '../http/status-http.js';

export class ErroPermissao extends AppError {
  readonly status = StatusHttp.PROIBIDO;

  constructor(codigo = 'sem_permissao', detalhes: DetalhesErro = {}) {
    super(codigo, 'Você não tem permissão para esta operação.', detalhes);
  }
}
