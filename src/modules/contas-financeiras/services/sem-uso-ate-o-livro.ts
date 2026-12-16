import type { VerificadorDeUsoDaConta } from './verificador-de-uso-da-conta.js';

const NENHUMA: ReadonlySet<string> = new Set<string>();

/**
 * Até o livro existir (S6.3), nenhuma conta tem uso: saldo inicial, data de corte e tipo seguem
 * editáveis. A S6.3 troca esta classe por um `EXISTS` em `movimentacoes` (e a S7, em extratos).
 */
export class SemUsoAteOLivro implements VerificadorDeUsoDaConta {
  async contasEmUso(): Promise<ReadonlySet<string>> {
    return Promise.resolve(NENHUMA);
  }
}
