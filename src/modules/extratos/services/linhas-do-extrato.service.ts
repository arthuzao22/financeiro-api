import type { Tx } from '../../../infra/db/banco.js';
import type {
  ConsultaDoExtrato,
  FiltrosDoExtrato,
  LinhaLida,
  LinhasDoExtratoRepository,
} from '../repositories/linhas-do-extrato.repository.js';

export type { ConsultaDoExtrato, FiltrosDoExtrato };

export interface LinhaNaLista extends LinhaLida {
  /** Só na conciliada. */
  readonly conciliacaoId: string | null;
}

/** O extrato da conta como a consulta o mostra, na transação de quem chama. Só leitura. */
export class LinhasDoExtratoService {
  constructor(private readonly linhas: Pick<LinhasDoExtratoRepository, 'listar' | 'conciliadas'>) {}

  /** São duas consultas: chame com `retratoUnico`. */
  async listar(tx: Tx, consulta: ConsultaDoExtrato): Promise<LinhaNaLista[]> {
    const lidas = await this.linhas.listar(tx, consulta);
    if (lidas.length === 0) return [];
    const { organizacaoId } = consulta.conta;
    const conciliadas = await this.linhas.conciliadas(tx, { organizacaoId, ids: lidas.map(({ id }) => id) });
    const porLinha = new Map(conciliadas.map(({ linhaId, conciliacaoId }) => [linhaId, conciliacaoId]));
    return lidas.map((linha) => ({ ...linha, conciliacaoId: porLinha.get(linha.id) ?? null }));
  }
}
