import type { Tx } from '../../../infra/db/banco.js';
import type { Prisma } from '../../../infra/db/generated/client.js';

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

  async criar(tx: Tx, nova: NovaConciliacao): Promise<void> {
    await this.criarVarias(tx, [nova]);
  }

  /**
   * Nascem `ativa`: as conciliações num comando e os itens de todas em outro. Item que já está em outra ativa
   * estoura `23505` (`conciliacao_itens_linha_uk`, `conciliacao_itens_movimentacao_uk`): quem chama traduz.
   */
  async criarVarias(tx: Tx, novas: readonly NovaConciliacao[]): Promise<void> {
    await tx.conciliacao.createMany({
      data: novas.map(({ id, organizacaoId, contaId, criadaPor }) => ({
        id,
        organizacaoId,
        contaId,
        criadaPor,
      })),
    });
    await tx.conciliacaoItem.createMany({ data: novas.flatMap((nova) => this.itensDa(nova)) });
  }

  /** Último comando da transação: antecipa o que o COMMIT conferiria (soma e linha anulada). */
  async conferir(tx: Tx): Promise<void> {
    await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
  }

  private itensDa(nova: NovaConciliacao): Prisma.ConciliacaoItemCreateManyInput[] {
    const { id: conciliacaoId, organizacaoId, contaId, linhaIds, movimentacaoIds } = nova;
    const comum = { organizacaoId, conciliacaoId, contaId };
    return [
      ...linhaIds.map((extratoLinhaId) => ({ ...comum, id: this.novoId(), extratoLinhaId })),
      ...movimentacaoIds.map((movimentacaoId) => ({ ...comum, id: this.novoId(), movimentacaoId })),
    ];
  }
}
