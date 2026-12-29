import type { ContextoDaImportacao } from '../../../domain/extratos/importacao.maquina.js';
import type { ContaDoExtrato } from '../../contas-financeiras/services/contas-para-extrato.service.js';
import type { DadosDaImportacao } from '../repositories/importacoes.repository.js';

export interface ImportacaoNaConta {
  readonly importacao: Pick<DadosDaImportacao, 'vencida' | 'temOutraAberta'>;
  readonly conta: Pick<ContaDoExtrato, 'ativa' | 'aceitaExtrato'>;
}

/** O que a máquina olha, igual para `acoesPermitidas` e para a ação. */
export function contextoDaImportacao({ importacao, conta }: ImportacaoNaConta): ContextoDaImportacao {
  return {
    prazoVencido: importacao.vencida,
    // O aceite vem no próprio pedido (D98): faltar não tira a ação da tela.
    faltaConfirmarConta: false,
    contaInativa: !conta.ativa,
    contaSemExtrato: !conta.aceitaExtrato,
    // Ainda não há conciliação (S7.7): quem a criar liga aqui.
    temLinhaConciliada: false,
    temOutraAberta: importacao.temOutraAberta,
  };
}
