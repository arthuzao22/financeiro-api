import { AppError } from './app-error.js';
import { StatusHttp } from '../http/status-http.js';

/** A ação não é válida a partir do estado atual. */
export class ErroTransicao extends AppError {
  readonly status = StatusHttp.CONFLITO;

  constructor(maquina: string, acao: string, estadoAtual: string) {
    super('transicao_invalida', `A ação '${acao}' não é permitida no estado '${estadoAtual}'.`, {
      maquina,
      acao,
      de: estadoAtual,
    });
  }
}
