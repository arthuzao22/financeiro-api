import type { Tx } from '../../../infra/db/banco.js';
import type { ContagemDoExtratoRepository } from '../repositories/contagem-do-extrato.repository.js';
import type { PeriodosDoExtratoRepository } from '../repositories/periodos-do-extrato.repository.js';

export interface PeriodoDaConta {
  readonly inicio: string;
  readonly fim: string;
}

/** Por conta; a que não tem linha não está em nenhum dos dois. */
export interface PendentesDoExtrato {
  readonly linhas: ReadonlyMap<string, number>;
  readonly periodos: ReadonlyMap<string, PeriodoDaConta>;
}

/** O que falta conciliar do lado do extrato, na transação de quem chama. Só leitura. */
export class PendentesDoExtratoService {
  constructor(
    private readonly contagem: Pick<ContagemDoExtratoRepository, 'pendentesPorConta'>,
    private readonly periodos: Pick<PeriodosDoExtratoRepository, 'porConta'>,
  ) {}

  /** São duas consultas: chame com `retratoUnico`. */
  async porConta(tx: Tx, organizacaoId: string): Promise<PendentesDoExtrato> {
    const contagens = await this.contagem.pendentesPorConta(tx, organizacaoId);
    const periodos = await this.periodos.porConta(tx, organizacaoId);
    return {
      linhas: new Map(contagens.map(({ contaId, linhas }) => [contaId, linhas])),
      periodos: new Map(periodos.map(({ contaId, inicio, fim }) => [contaId, { inicio, fim }])),
    };
  }
}
