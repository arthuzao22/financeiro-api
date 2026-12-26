import type { RecusaDoItem, RecusasDaBaixa } from './recusas-da-baixa.js';

/** A rota de uma parcela: o erro original, sem dizer de que item é. */
export class RecusaUnica implements RecusasDaBaixa {
  /** A data futura sai de `Baixa.registrar`, depois das recusas do título e da parcela (S6.4b). */
  exigirDataDoPedido(): void {
    // Nada a conferir antes.
  }

  exigirNenhuma([primeira]: readonly RecusaDoItem[]): void {
    if (primeira !== undefined) throw primeira.erro;
  }
}
