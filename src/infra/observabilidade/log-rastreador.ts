import type { Logger } from '../logger.js';
import type { ContextoDoErro, RastreadorDeErros } from './rastreador-de-erros.js';

/** Sem Sentry: tudo vira log de erro marcado com `alerta: true`, que o provedor filtra e avisa. */
export class LogRastreador implements RastreadorDeErros {
  constructor(private readonly logger: Logger) {}

  capturar(erro: unknown, contexto: ContextoDoErro): void {
    this.logger.error({ err: erro, ...contexto, alerta: true }, 'erro inesperado');
  }

  alertar(mensagem: string, contexto: ContextoDoErro): void {
    this.logger.error({ ...contexto, alerta: true }, mensagem);
  }

  async encerrar(): Promise<void> {
    await Promise.resolve();
  }
}
