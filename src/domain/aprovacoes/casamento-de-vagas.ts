/**
 * Casa pessoas com vagas, cada pessoa em no máximo uma (casamento bipartido por caminho aumentante).
 * Quando a vaga nova só tem gente já ocupada, tenta remanejar quem ocupa para outra vaga.
 */
export class CasamentoDeVagas {
  /** Pessoa → elegíveis da vaga que ela ocupa. */
  private readonly ocupadas = new Map<string, readonly string[]>();

  /** Preenche mais uma vaga; `false` quando nenhum remanejamento consegue. */
  ocupar(elegiveis: readonly string[]): boolean {
    return this.acomodar(elegiveis, new Set());
  }

  /** Quem está livre vem primeiro: só remaneja quando precisa (a lista de regras confere até 100 delas). */
  private acomodar(elegiveis: readonly string[], visitadas: Set<string>): boolean {
    const pessoa =
      elegiveis.find((candidata) => !this.ocupadas.has(candidata)) ??
      elegiveis.find((candidata) => this.libera(candidata, visitadas));
    if (pessoa === undefined) return false;
    this.ocupadas.set(pessoa, elegiveis);
    return true;
  }

  /**
   * A vaga da pessoa pode ficar com outra. Aqui ela está sempre ocupada (`acomodar` pega antes quem
   * está livre): a checagem de `undefined` existe só pelo tipo do `Map.get`.
   */
  private libera(pessoa: string, visitadas: Set<string>): boolean {
    if (visitadas.has(pessoa)) return false;
    visitadas.add(pessoa);
    const vagaAtual = this.ocupadas.get(pessoa);
    return vagaAtual === undefined || this.acomodar(vagaAtual, visitadas);
  }
}
