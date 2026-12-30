import type { ContextoDaImportacao } from '../../../domain/extratos/importacao.maquina.js';
import type { ContaDoExtrato } from '../../contas-financeiras/services/contas-para-extrato.service.js';
import type { DadosDaImportacao } from '../repositories/importacoes.repository.js';

export interface ImportacaoNaConta {
  readonly importacao: Pick<DadosDaImportacao, 'vencida' | 'temOutraAberta' | 'temLinhaConciliada'>;
  readonly conta: Pick<ContaDoExtrato, 'ativa' | 'aceitaExtrato'>;
  /**
   * Só pesa em desfazer: quem mostra uma confirmada tem de calcular. Sem ele, `false`, que serve à
   * recém-confirmada (linhas novas, nunca conciliadas) e às ações, que conferem com a conta travada.
   */
  readonly temLancamentoSolto?: boolean;
}

/** O que a máquina olha, igual para `acoesPermitidas` e para a ação. */
export function contextoDaImportacao({
  importacao,
  conta,
  temLancamentoSolto = false,
}: ImportacaoNaConta): ContextoDaImportacao {
  return {
    prazoVencido: importacao.vencida,
    // O aceite vem no próprio pedido (D98): faltar não tira a ação da tela.
    faltaConfirmarConta: false,
    contaInativa: !conta.ativa,
    contaSemExtrato: !conta.aceitaExtrato,
    temLinhaConciliada: importacao.temLinhaConciliada,
    temLancamentoSolto,
    temOutraAberta: importacao.temOutraAberta,
  };
}
