import type { Logger } from '../logger.js';
import type { RastreadorDeErros } from '../observabilidade/rastreador-de-erros.js';

/** Passado a cada rodada: um laço longo confere `ativa()` a cada volta para respeitar o `parar()`. */
export interface ControleDaVarredura {
  ativa(): boolean;
}

export interface DefinicaoVarredura {
  readonly nome: string;
  readonly intervaloMs: number;
  readonly executar: (controle: ControleDaVarredura) => Promise<unknown>;
}

/**
 * Repete uma tarefa em intervalos menores que 1 minuto (ex.: publicar o outbox). A próxima rodada
 * só começa depois que a anterior terminar, e uma falha é registrada (log e rastreador) sem
 * interromper as seguintes.
 */
export class VarreduraPeriodica {
  private temporizador: NodeJS.Timeout | null = null;
  private rodada: Promise<void> = Promise.resolve();
  private ligada = false;
  private readonly controle: ControleDaVarredura = { ativa: () => this.ligada };

  constructor(
    private readonly definicao: DefinicaoVarredura,
    private readonly logger: Logger,
    private readonly rastreador: RastreadorDeErros,
  ) {}

  iniciar(): void {
    this.ligada = true;
    this.agendar();
  }

  /** Espera a rodada em curso: o processo não encerra com uma transação pela metade. */
  async parar(): Promise<void> {
    this.ligada = false;
    if (this.temporizador !== null) clearTimeout(this.temporizador);
    await this.rodada;
  }

  private agendar(): void {
    this.temporizador = setTimeout(() => {
      this.rodada = this.rodar();
    }, this.definicao.intervaloMs);
  }

  private async rodar(): Promise<void> {
    const { nome, executar } = this.definicao;
    try {
      await executar(this.controle);
    } catch (erro) {
      this.logger.error({ err: erro, nome }, 'falha na varredura');
      this.rastreador.capturar(erro, { varredura: nome });
    }
    if (this.ligada) this.agendar();
  }
}
