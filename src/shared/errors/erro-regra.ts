import { AppError, type DetalhesErro } from './app-error.js';
import { StatusHttp } from '../http/status-http.js';

/** Uma regra de negócio recusou a operação (guard, regra com banco). */
export class ErroRegra extends AppError {
  readonly status = StatusHttp.REGRA_VIOLADA;

  constructor(codigo: string, detalhes: DetalhesErro = {}) {
    super(codigo, 'A operação viola uma regra de negócio.', detalhes);
  }
}
