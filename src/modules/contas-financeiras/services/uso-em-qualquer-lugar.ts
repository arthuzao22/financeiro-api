import type { Tx } from '../../../infra/db/banco.js';
import type { VerificadorDeUsoDaConta } from './verificador-de-uso-da-conta.js';

/** A conta está em uso se algum dos lugares diz que está (D48 c): o livro ou o extrato do banco. */
export class UsoEmQualquerLugar implements VerificadorDeUsoDaConta {
  constructor(private readonly lugares: readonly VerificadorDeUsoDaConta[]) {}

  async contasEmUso(tx: Tx, organizacaoId: string, ids: readonly string[]): Promise<ReadonlySet<string>> {
    const emUso = new Set<string>();
    for (const lugar of this.lugares) {
      for (const id of await lugar.contasEmUso(tx, organizacaoId, ids)) emUso.add(id);
    }
    return emUso;
  }
}
