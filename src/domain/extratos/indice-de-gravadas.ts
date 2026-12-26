import type { LinhaGravada } from './linha-gravada.js';

/**
 * Linhas gravadas agrupadas por uma chave. `usadas` é o mesmo conjunto em todos os índices de uma
 * classificação: a linha retirada por um deles não sai mais por nenhum. Cada linha é visitada uma vez por
 * índice, então o custo total é linear.
 */
export class IndiceDeGravadas {
  private readonly filas = new Map<string, LinhaGravada[]>();

  constructor(
    gravadas: readonly LinhaGravada[],
    chave: (gravada: LinhaGravada) => string,
    private readonly usadas: Set<LinhaGravada>,
  ) {
    // De trás para a frente: `pop` devolve primeiro a que veio primeiro.
    for (const gravada of gravadas.toReversed()) {
      const fila = this.filas.get(chave(gravada));
      if (fila === undefined) this.filas.set(chave(gravada), [gravada]);
      else fila.push(gravada);
    }
  }

  retirar(chave: string): LinhaGravada | null {
    const fila = this.filas.get(chave) ?? [];
    let gravada = fila.pop();
    while (gravada !== undefined && this.usadas.has(gravada)) gravada = fila.pop();
    if (gravada === undefined) return null;
    this.usadas.add(gravada);
    return gravada;
  }
}
