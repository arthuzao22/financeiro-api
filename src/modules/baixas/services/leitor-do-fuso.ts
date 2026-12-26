import type { Tx } from '../../../infra/db/banco.js';

/** O fuso (IANA) da empresa, para o "hoje". */
export interface LeitorDoFuso {
  ler(tx: Tx, organizacaoId: string): Promise<string>;
}
