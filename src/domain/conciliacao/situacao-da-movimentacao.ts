/**
 * Como a movimentação está diante do extrato do banco. Não é gravada e muda sem ninguém tocar nela: importar ou
 * desfazer uma importação muda o período do extrato da conta.
 *
 * - `conciliada`: está numa conciliação ativa;
 * - `pendente`: espera a linha dela no extrato (data no período importado, ou nascida de uma linha);
 * - `sem_extrato`: fora do período já importado da conta;
 * - `nao_precisa`: conta caixa, ajuste de saldo que não nasceu do extrato, ou original e estorno que se anulam.
 */
export const SITUACOES_NA_CONCILIACAO = ['conciliada', 'pendente', 'sem_extrato', 'nao_precisa'] as const;
export type SituacaoNaConciliacao = (typeof SITUACOES_NA_CONCILIACAO)[number];
