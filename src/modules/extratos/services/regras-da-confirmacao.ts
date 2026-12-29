import { compararConta } from '../../../domain/extratos/conta-do-arquivo.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import { exigirJustificativa } from '../../../shared/validators/justificativa.js';
import type { ContaDoExtrato } from '../../contas-financeiras/services/contas-para-extrato.service.js';
import type { ConferenciaDaEscolha } from '../repositories/importacao-linhas.repository.js';
import type { DadosDaImportacao } from '../repositories/importacoes.repository.js';
import type { EntradaConfirmarImportacao } from '../validators/confirmar-importacao.validator.js';
import { previaDesatualizada } from './recusas-da-importacao.js';

export interface ConfirmacaoAConferir {
  readonly importacao: Pick<DadosDaImportacao, 'contaSituacao' | 'contasDoArquivo' | 'contadores'>;
  readonly conta: Pick<ContaDoExtrato, 'escolhida'>;
  readonly escolha: ConferenciaDaEscolha;
  readonly entrada: EntradaConfirmarImportacao;
}

/** O número ou o tipo da conta mudou, e o arquivo agora parece ser de outra: a pessoa não viu esse aviso. */
function passouADivergir({ importacao, conta }: ConfirmacaoAConferir): boolean {
  if (importacao.contaSituacao === 'diverge') return false;
  return compararConta(importacao.contasDoArquivo?.lida ?? null, conta.escolhida) === 'diverge';
}

/** RN-07c: quem decide a possível duplicada é a pessoa; nada entra nem sai calado. */
function conferirDuplicadas({ importacao, escolha, entrada }: ConfirmacaoAConferir): void {
  const { possiveisDuplicadas: quantidade } = importacao.contadores;
  if (quantidade > 0 && entrada.duplicadasAceitas === undefined) {
    throw new ErroRegra('duplicadas_sem_decisao', { quantidade });
  }
  const { naoSaoDuplicadas: posicoes } = escolha;
  if (posicoes.length > 0) throw new ErroRegra('linha_nao_e_possivel_duplicada', { posicoes });
}

/**
 * O que se confere depois do estado, do prazo e da conta, nesta ordem: 409 `previa_desatualizada`, 422
 * `duplicadas_sem_decisao`, `linha_nao_e_possivel_duplicada` e `justificativa_obrigatoria`. Devolve a
 * justificativa a gravar: só com alguma duplicada aceita (RN-17); sem isso, a que veio é ignorada.
 */
export function conferirConfirmacao(confirmacao: ConfirmacaoAConferir): string | null {
  const { escolha, entrada } = confirmacao;
  if (escolha.corteMudouLinhas || passouADivergir(confirmacao)) throw previaDesatualizada();
  conferirDuplicadas(confirmacao);
  const { duplicadasAceitas = [], justificativa } = entrada;
  return duplicadasAceitas.length === 0 ? null : exigirJustificativa(justificativa);
}
