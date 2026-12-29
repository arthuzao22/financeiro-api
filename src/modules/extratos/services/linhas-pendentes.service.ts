import type { AlvoDaConciliacao } from '../../../domain/conciliacao/alvo-da-conciliacao.js';
import type { LinhaPendente } from '../../../domain/conciliacao/candidata.js';
import type { QuantasNoAlvo } from '../../../domain/conciliacao/contagem-por-alvo.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ContaDoExtratoGravado } from '../repositories/extrato-linhas.repository.js';
import type {
  LinhaEmDisputa,
  LinhasPendentesRepository,
  PaginaDePendentes,
  PosicaoNoExtrato,
} from '../repositories/linhas-pendentes.repository.js';

export type { ContaDoExtratoGravado, LinhaEmDisputa, PosicaoNoExtrato };

/** O extrato como a conciliação o usa, na transação de quem chama. Só leitura. */
export class LinhasPendentesService {
  constructor(private readonly linhas: LinhasPendentesRepository) {}

  async listar(tx: Tx, conta: ContaDoExtratoGravado, pagina: PaginaDePendentes): Promise<LinhaPendente[]> {
    return this.linhas.listar(tx, conta, pagina);
  }

  async contar(
    tx: Tx,
    conta: ContaDoExtratoGravado,
    alvos: readonly AlvoDaConciliacao[],
  ): Promise<QuantasNoAlvo[]> {
    return alvos.length === 0 ? [] : this.linhas.contar(tx, conta, alvos);
  }

  async dosAlvos(
    tx: Tx,
    conta: ContaDoExtratoGravado,
    alvos: readonly AlvoDaConciliacao[],
  ): Promise<LinhaEmDisputa[]> {
    return alvos.length === 0 ? [] : this.linhas.dosAlvos(tx, conta, alvos);
  }
}
