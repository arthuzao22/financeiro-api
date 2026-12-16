import { z } from 'zod';
import {
  FUNCOES_DE_CATEGORIA,
  type FuncaoDaCategoria,
} from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /categorias/:id/atribuir-funcao`: a função vem da categoria que a tinha (D47 b). */
export interface EntradaAtribuirFuncao {
  readonly versao: number;
  readonly funcao: FuncaoDaCategoria;
}

export class AtribuirFuncaoValidator extends ValidadorEntrada<EntradaAtribuirFuncao> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema,
      funcao: z.enum(FUNCOES_DE_CATEGORIA).describe('Uma das 11 funções fixas (nunca null)'),
    })
    .strict();
}
