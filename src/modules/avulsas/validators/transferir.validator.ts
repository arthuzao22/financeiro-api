import { z } from 'zod';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import {
  DataDoLancamentoSchema,
  DescricaoDoLancamentoSchema,
  ValorDoLancamentoSchema,
} from './campos-do-lancamento.js';

/** Sem nome de conta, que pode mudar (D84 b). */
const DESCRICAO_PADRAO = 'Transferência entre contas';

/** `POST /transferencias` (S6.8c, D84 b). */
export interface EntradaTransferir {
  readonly contaOrigemId: string;
  readonly contaDestinoId: string;
  readonly valor: Dinheiro;
  readonly dataEfetiva: DataDeNegocio;
  /** Já com o padrão. */
  readonly descricao: string;
}

export class TransferirValidator extends ValidadorEntrada<EntradaTransferir> {
  protected readonly schema = z
    .object({
      contaOrigemId: UuidSchema.describe('Conta ativa da empresa de onde o dinheiro sai'),
      contaDestinoId: UuidSchema.describe('Outra conta ativa da empresa, em que ele entra'),
      valor: ValorDoLancamentoSchema.describe('Maior que zero; a tarifa do banco é outro lançamento'),
      dataEfetiva: DataDoLancamentoSchema,
      descricao: DescricaoDoLancamentoSchema.default(DESCRICAO_PADRAO).describe(
        'Texto das duas linhas do livro',
      ),
    })
    .strict();
}
