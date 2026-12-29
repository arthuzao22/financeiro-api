import type { Tx } from '../../../infra/db/banco.js';

export interface NovaConciliacao {
  readonly id: string;
  readonly organizacaoId: string;
  readonly contaId: string;
  readonly linhaIds: readonly string[];
  readonly movimentacaoIds: readonly string[];
  readonly criadaPor: string;
}

/** `conciliacoes` e `conciliacao_itens` (09b), sempre em `comTenant`. Os itens só entram ao criar. */
export class ConciliacoesRepository {
  constructor(private readonly novoId: () => string) {}

  /**
   * Nasce `ativa`, com os itens num comando só. Item que já está em outra ativa estoura `23505`
   * (`conciliacao_itens_linha_uk`, `conciliacao_itens_movimentacao_uk`): quem chama traduz.
   */
  async criar(tx: Tx, nova: NovaConciliacao): Promise<void> {
    const { id, organizacaoId, contaId, linhaIds, movimentacaoIds, criadaPor } = nova;
    await tx.conciliacao.createMany({ data: [{ id, organizacaoId, contaId, criadaPor }] });
    const comum = { organizacaoId, conciliacaoId: id, contaId };
    const doExtrato = linhaIds.map((extratoLinhaId) => ({ ...comum, id: this.novoId(), extratoLinhaId }));
    const doLivro = movimentacaoIds.map((movimentacaoId) => ({
      ...comum,
      id: this.novoId(),
      movimentacaoId,
    }));
    await tx.conciliacaoItem.createMany({ data: [...doExtrato, ...doLivro] });
  }

  /** Último comando da transação: antecipa o que o COMMIT conferiria (soma e linha anulada). */
  async conferir(tx: Tx): Promise<void> {
    await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
  }
}
