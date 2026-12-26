/**
 * Número da linha de uma posição do texto. Só anda para a frente: guarda a próxima quebra em vez de
 * procurá-la de novo a cada marca, o que num arquivo de uma linha só faria o tempo crescer ao quadrado.
 */
export class ContadorDeLinhas {
  private numero = 1;
  private proximaQuebra: number;

  constructor(private readonly texto: string) {
    this.proximaQuebra = this.quebraDepoisDe(0);
  }

  avancarAte(posicao: number): void {
    while (this.proximaQuebra < posicao) {
      this.numero += 1;
      this.proximaQuebra = this.quebraDepoisDe(this.proximaQuebra + 1);
    }
  }

  get linha(): number {
    return this.numero;
  }

  private quebraDepoisDe(posicao: number): number {
    const quebra = this.texto.indexOf('\n', posicao);
    return quebra === -1 ? this.texto.length : quebra;
  }
}
