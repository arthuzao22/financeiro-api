import { z } from 'zod';
import {
  cabeNoExtrato,
  MAXIMO_DE_DIAS_DO_EXTRATO,
} from '../../../domain/contas-financeiras/extrato-da-conta.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { CamposPeriodo, exigirInicioAteFim } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `GET /contas/:id/extrato`: as duas datas são obrigatórias (D85 h). */
export interface EntradaExtratoDaConta {
  readonly inicio: string;
  readonly fim: string;
}

const MENSAGEM = `O período vai até ${String(MAXIMO_DE_DIAS_DO_EXTRATO)} dias`;

/** Com outro erro, a data pode ainda ser o texto recebido, e convertê-la lançaria: não confere. */
function periodoDoPedido(entrada: EntradaExtratoDaConta, contexto: z.RefinementCtx): void {
  if (contexto.issues.length > 0) return;
  exigirInicioAteFim(entrada, contexto);
  const [inicio, fim] = [DataDeNegocio.deTexto(entrada.inicio), DataDeNegocio.deTexto(entrada.fim)];
  if (!cabeNoExtrato(inicio, fim)) {
    contexto.addIssue({ code: 'custom', message: MENSAGEM, path: ['fim'] });
  }
}

export class ExtratoDaContaValidator extends ValidadorEntrada<EntradaExtratoDaConta> {
  protected readonly schema = z
    .object({
      inicio: CamposPeriodo.inicio.describe('Primeiro dia; antes da data de corte da conta, vale o corte'),
      fim: CamposPeriodo.fim.describe(
        'Último dia (inclusive), até 366 dias contando o inicio; pode ser no futuro',
      ),
    })
    .strict()
    .superRefine(periodoDoPedido);
}
