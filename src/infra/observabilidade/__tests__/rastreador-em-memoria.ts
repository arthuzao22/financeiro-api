import type { ContextoDoErro, RastreadorDeErros } from '../rastreador-de-erros.js';

/** Guarda o que foi capturado e alertado, para os testes conferirem. */
export class RastreadorEmMemoria implements RastreadorDeErros {
  readonly erros: { erro: unknown; contexto: ContextoDoErro }[] = [];
  readonly alertas: { mensagem: string; contexto: ContextoDoErro }[] = [];
  encerrado = false;

  capturar(erro: unknown, contexto: ContextoDoErro): void {
    this.erros.push({ erro, contexto });
  }

  alertar(mensagem: string, contexto: ContextoDoErro): void {
    this.alertas.push({ mensagem, contexto });
  }

  async encerrar(): Promise<void> {
    this.encerrado = true;
    await Promise.resolve();
  }
}
