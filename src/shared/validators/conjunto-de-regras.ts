import type { Regra } from './regra.js';

/** Executa regras em ordem; a primeira que falhar interrompe com o erro dela. */
export class ConjuntoDeRegras<C> {
  constructor(private readonly regras: readonly Regra<C>[]) {}

  async verificar(contexto: C): Promise<void> {
    for (const regra of this.regras) await regra.verificar(contexto);
  }
}
