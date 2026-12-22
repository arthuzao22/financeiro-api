import { z } from 'zod';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { algumCampoAlemDaVersao } from '../../../shared/validators/campos-de-cadastro.js';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CamposDaRegra, type EntradaDoNivel } from './campos-da-regra.js';

/** O que o PATCH pode mudar: ausente mantém; `null` na faixa tira o limite; lista troca a inteira. */
export interface MudancasDaRegra {
  readonly nome?: string | undefined;
  readonly prioridade?: number | undefined;
  readonly ativo?: boolean | undefined;
  readonly valorMinimo?: Dinheiro | null | undefined;
  readonly valorMaximo?: Dinheiro | null | undefined;
  readonly categoriaIds?: readonly string[] | undefined;
  readonly centroDeCustoIds?: readonly string[] | undefined;
  readonly niveis?: readonly EntradaDoNivel[] | undefined;
}

/** `PATCH /aprovacoes/regras/:id`. `tipoTitulo` não muda. */
export interface EntradaAlterarRegra extends MudancasDaRegra {
  readonly versao: number;
}

const C = CamposDaRegra;

export class AlterarRegraDeAprovacaoValidator extends ValidadorEntrada<EntradaAlterarRegra> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema,
      nome: C.nome.optional(),
      prioridade: C.prioridade.optional(),
      ativo: C.ativo.optional(),
      valorMinimo: C.valorMinimo.optional(),
      valorMaximo: C.valorMaximo.optional(),
      categoriaIds: C.categoriaIds.optional(),
      centroDeCustoIds: C.centroDeCustoIds.optional(),
      niveis: C.niveis.optional(),
    })
    .strict()
    .superRefine(algumCampoAlemDaVersao)
    .meta({ minProperties: 2 });
}
