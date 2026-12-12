import type { ZodError } from 'zod';
import { AppError } from './app-error.js';
import { StatusHttp } from '../http/status-http.js';

export interface CampoInvalido {
  readonly caminho: string;
  readonly mensagem: string;
}

export class ErroValidacao extends AppError {
  readonly status = StatusHttp.REQUISICAO_INVALIDA;

  constructor(codigo: string, campos: readonly CampoInvalido[] = []) {
    super(codigo, 'Os dados enviados são inválidos.', { campos });
  }

  static deZod(erro: ZodError): ErroValidacao {
    const campos = erro.issues.map((issue) => ({ caminho: issue.path.join('.'), mensagem: issue.message }));
    return new ErroValidacao('validacao', campos);
  }
}
