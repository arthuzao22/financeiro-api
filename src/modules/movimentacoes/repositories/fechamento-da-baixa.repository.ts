import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { identificador } from '../../../infra/db/sql.js';

/**
 * As conferências adiadas que a baixa, a avulsa e o estorno disparam: o livro (08), `valor_baixado`, o título
 * (06g, 08b) e o excesso (08d). `movimentacoes_valor_baixado` só roda no estorno, e `movimentacoes_par`, na
 * transferência e no estorno dela: antecipar a que não disparou não faz nada.
 * Fora daqui, `solicitacoes_aprovacao_coerente`, que o encerramento do pedido dispara: roda no COMMIT, e
 * cancelar o excesso pendente não muda o que ela confere.
 */
export const CONFERENCIAS_DA_BAIXA = [
  'movimentacoes_fecha',
  'movimentacoes_par',
  'movimentacao_alocacoes_fecha',
  'movimentacao_classificacoes_fecha',
  'parcelas_valor_baixado',
  'movimentacao_alocacoes_valor_baixado',
  'movimentacoes_valor_baixado',
  'titulos_coerente',
  'parcelas_titulo_coerente_mudanca',
  'parcelas_cancelado_sem_parcela_viva',
  'parcelas_sem_excesso_pendente',
] as const;

const NOMES = Prisma.join(CONFERENCIAS_DA_BAIXA.map((nome) => identificador(nome, CONFERENCIAS_DA_BAIXA)));

/** Antecipa o que o COMMIT conferiria. */
export class FechamentoDaBaixaRepository {
  /**
   * Último comando da transação: depois dele cada gravação é conferida na hora, ainda pela metade. Com título,
   * parcelas e contas travados, uma recusa aqui é defeito nosso: sobe como veio (500), sem virar 4xx.
   */
  async conferir(tx: Tx): Promise<void> {
    await tx.$executeRaw`SET CONSTRAINTS ${NOMES} IMMEDIATE`;
  }
}
