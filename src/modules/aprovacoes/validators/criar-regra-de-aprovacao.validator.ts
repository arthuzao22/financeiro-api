import { z } from 'zod';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CamposDaRegra, type EntradaDoNivel } from './campos-da-regra.js';

/** `POST /aprovacoes/regras`. Defeito de conteúdo (faixa, níveis) é 422 do domínio. */
export interface EntradaCriarRegra {
  readonly nome: string;
  readonly prioridade: number;
  readonly ativo: boolean;
  /** Só título a pagar tem alçada (D61 a). */
  readonly tipoTitulo: 'pagar';
  readonly valorMinimo: Dinheiro | null;
  readonly valorMaximo: Dinheiro | null;
  readonly categoriaIds: readonly string[];
  readonly centroDeCustoIds: readonly string[];
  readonly niveis: readonly EntradaDoNivel[];
}

const C = CamposDaRegra;

export class CriarRegraDeAprovacaoValidator extends ValidadorEntrada<EntradaCriarRegra> {
  protected readonly schema = z
    .object({
      nome: C.nome,
      prioridade: C.prioridade.default(0),
      ativo: C.ativo.default(true),
      tipoTitulo: z.literal('pagar').default('pagar').describe('Só título a pagar tem alçada'),
      valorMinimo: C.valorMinimo.default(null),
      valorMaximo: C.valorMaximo.default(null),
      categoriaIds: C.categoriaIds.default([]),
      centroDeCustoIds: C.centroDeCustoIds.default([]),
      niveis: C.niveis,
    })
    .strict();
}
