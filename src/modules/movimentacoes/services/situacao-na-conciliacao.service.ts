import type { SituacaoNaConciliacao } from '../../../domain/conciliacao/situacao-da-movimentacao.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ConsultaDoLivro } from '../repositories/listagem-de-movimentacoes.repository.js';
import type {
  PendentesDaConta,
  SituacaoNaConciliacaoRepository,
} from '../repositories/situacao-na-conciliacao.repository.js';
import type { LinhasJaLidas } from '../repositories/situacao-na-conciliacao.sql.js';
import type { PeriodosDoExtrato } from './periodos-do-extrato.js';

export type { PendentesDaConta };

/**
 * A situação das movimentações diante do extrato, na transação de quem chama. O período e a situação são consultas
 * separadas: chame com `retratoUnico`. Só leitura.
 */
export class SituacaoNaConciliacaoService {
  constructor(
    private readonly situacoes: Pick<
      SituacaoNaConciliacaoRepository,
      'pendentesPorConta' | 'idsDaPagina' | 'das'
    >,
    private readonly extrato: PeriodosDoExtrato,
  ) {}

  /** As pendentes de cada conta que tem alguma. Lê o livro da empresa inteiro. */
  async pendentesPorConta(tx: Tx, organizacaoId: string): Promise<PendentesDaConta[]> {
    const periodos = await this.extrato.porConta(tx, organizacaoId);
    return this.situacoes.pendentesPorConta(tx, { organizacaoId, periodos });
  }

  /** Os ids da página da consulta, só com as desta situação. */
  async idsDaPagina(tx: Tx, consulta: ConsultaDoLivro, situacao: SituacaoNaConciliacao): Promise<string[]> {
    const periodos = await this.extrato.porConta(tx, consulta.organizacaoId);
    return this.situacoes.idsDaPagina(tx, { periodos, consulta, situacao });
  }

  /** A de cada linha já lida, pelo id. */
  async das(tx: Tx, lidas: LinhasJaLidas): Promise<ReadonlyMap<string, SituacaoNaConciliacao>> {
    if (lidas.linhas.length === 0) return new Map();
    const periodos = await this.extrato.porConta(tx, lidas.organizacaoId);
    const situacoes = await this.situacoes.das(tx, { ...lidas, periodos });
    return new Map(situacoes.map(({ id, situacao }) => [id, situacao]));
  }
}
