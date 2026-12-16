import { z } from 'zod';
import type { TipoDeContaFinanceira } from '../../../domain/contas-financeiras/tipo-de-conta-financeira.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CamposDeCadastroDaConta, trioCoerente } from './campos-da-conta.js';

/** `POST /contas`: o trio ausente vale `null`; saldo inicial e data de corte obrigatórios. */
export interface EntradaCriarConta {
  readonly tipo: TipoDeContaFinanceira;
  readonly nome: string;
  readonly bancoCodigo: string | null;
  readonly agencia: string | null;
  readonly conta: string | null;
  readonly saldoInicial: Dinheiro;
  /** "AAAA-MM-DD". */
  readonly dataSaldoInicial: string;
}

const C = CamposDeCadastroDaConta;

export class CriarContaValidator extends ValidadorEntrada<EntradaCriarConta> {
  protected readonly schema = z
    .object({
      tipo: C.tipo,
      nome: C.nome,
      bancoCodigo: C.bancoCodigo.default(null),
      agencia: C.agencia.default(null),
      conta: C.conta.default(null),
      saldoInicial: C.saldoInicial,
      dataSaldoInicial: C.dataSaldoInicial,
    })
    .strict()
    .superRefine(trioCoerente);
}
