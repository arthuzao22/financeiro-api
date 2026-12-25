import { z } from 'zod';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CAMPOS_DO_PAGAMENTO, type DadosDoPagamento } from './campos-do-pagamento.js';

/** `POST /titulos/:id/baixas/excesso` (S6.4e3): o pagamento recusado; o teto quem calcula é a API (D74 b). */
export type EntradaPedirExcesso = DadosDoPagamento;

export class PedirExcessoValidator extends ValidadorEntrada<EntradaPedirExcesso> {
  protected readonly schema = z.object(CAMPOS_DO_PAGAMENTO).strict();
}
