import type { AlvoDaConciliacao } from '../../../domain/conciliacao/alvo-da-conciliacao.js';
import type { LinhaPendente } from '../../../domain/conciliacao/candidata.js';
import type { QuantasNoAlvo } from '../../../domain/conciliacao/contagem-por-alvo.js';
import type { LinhaAConciliar } from '../../../domain/conciliacao/lado-da-conciliacao.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ContaDoExtratoGravado } from '../repositories/extrato-linhas.repository.js';
import type {
  IdDaLinha,
  LinhaDoExtrato,
  LinhaEmDisputa,
  LinhasPendentesRepository,
  PaginaDePendentes,
  PosicaoNoExtrato,
} from '../repositories/linhas-pendentes.repository.js';

export type { ContaDoExtratoGravado, LinhaDoExtrato, LinhaEmDisputa, PosicaoNoExtrato };

/** O extrato como a conciliação o usa, na transação de quem chama. Só leitura. */
export class LinhasPendentesService {
  constructor(private readonly linhas: LinhasPendentesRepository) {}

  async listar(tx: Tx, conta: ContaDoExtratoGravado, pagina: PaginaDePendentes): Promise<LinhaPendente[]> {
    return this.linhas.listar(tx, conta, pagina);
  }

  /** As que ainda esperam conciliação, na ordem dos ids. A conciliada, a anulada e a de outra conta não vêm. */
  async pendentesPorId(
    tx: Tx,
    conta: ContaDoExtratoGravado,
    ids: readonly string[],
  ): Promise<LinhaPendente[]> {
    const lidas = await this.linhas.pendentesPorId(tx, conta, ids);
    const porId = new Map(lidas.map((linha) => [linha.id, linha]));
    return ids.flatMap((id) => porId.get(id) ?? []);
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

  /** Pelos ids, também anuladas e já conciliadas. A que não é desta conta não vem. */
  async escolhidas(tx: Tx, conta: ContaDoExtratoGravado, ids: readonly string[]): Promise<LinhaAConciliar[]> {
    return this.linhas.escolhidas(tx, conta, ids);
  }

  /** Também anulada ou conciliada; `null` se não é da empresa. Sem trava: a de quem chama é a da conta. */
  async buscar(tx: Tx, chave: IdDaLinha): Promise<LinhaDoExtrato | null> {
    return this.linhas.buscar(tx, chave);
  }
}
