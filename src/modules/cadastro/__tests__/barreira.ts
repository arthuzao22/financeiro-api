/**
 * Ponto de encontro para provocar corridas de forma determinística: as `participantes` primeiras
 * chegadas esperam até a última chegar; as seguintes passam direto.
 */
export class Barreira {
  private chegadas = 0;
  private liberar: () => void = () => undefined;
  private readonly aberta: Promise<void>;

  constructor(private readonly participantes: number) {
    this.aberta = new Promise<void>((resolve) => {
      this.liberar = resolve;
    });
  }

  async chegar(): Promise<void> {
    this.chegadas += 1;
    if (this.chegadas >= this.participantes) this.liberar();
    await this.aberta;
  }
}
