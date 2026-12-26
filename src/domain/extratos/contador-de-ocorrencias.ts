import type { LinhaGravada } from './linha-gravada.js';

/**
 * Numera as linhas de mesma impressão digital a partir da maior ocorrência gravada, e não da quantidade: com
 * a primeira anulada (D97) e a segunda valendo, contar daria 2 de novo e bateria no índice único.
 */
export class ContadorDeOcorrencias {
  private readonly ultimas = new Map<string, number>();

  constructor(gravadas: readonly LinhaGravada[]) {
    for (const { impressaoDigital, ocorrencia } of gravadas) {
      this.ultimas.set(impressaoDigital, Math.max(ocorrencia, this.ultima(impressaoDigital)));
    }
  }

  proxima(impressaoDigital: string): number {
    const ocorrencia = this.ultima(impressaoDigital) + 1;
    this.ultimas.set(impressaoDigital, ocorrencia);
    return ocorrencia;
  }

  private ultima(impressaoDigital: string): number {
    return this.ultimas.get(impressaoDigital) ?? 0;
  }
}
