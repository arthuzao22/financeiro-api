import { z } from 'zod';
import { PAPEIS, type Papel, type PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { ListaDePermissoesSchema, semPermissaoNasDuasListas } from './permissoes-do-membro.js';

/**
 * `PATCH /equipe/:id`: só o que veio muda (ao menos um de papel, extras e negadas); a lista
 * enviada substitui a gravada. `versao` obrigatória (trava otimista, D32 (h)).
 */
export interface EntradaAlterarMembro {
  readonly versao: number;
  readonly papel?: Papel | undefined;
  readonly permissoesExtra?: readonly PermissaoDaEmpresa[] | undefined;
  readonly permissoesNegadas?: readonly PermissaoDaEmpresa[] | undefined;
}

function algumaMudanca(entrada: EntradaAlterarMembro, contexto: z.RefinementCtx): void {
  const { papel, permissoesExtra, permissoesNegadas } = entrada;
  if (papel !== undefined || permissoesExtra !== undefined || permissoesNegadas !== undefined) return;
  contexto.addIssue({
    code: 'custom',
    message: 'Envie ao menos um de papel, permissoesExtra e permissoesNegadas',
    path: [],
  });
}

export class AlterarMembroValidator extends ValidadorEntrada<EntradaAlterarMembro> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema,
      papel: z.enum(PAPEIS).optional(),
      permissoesExtra: ListaDePermissoesSchema.optional(),
      permissoesNegadas: ListaDePermissoesSchema.optional(),
    })
    .strict()
    .superRefine(algumaMudanca)
    .superRefine(semPermissaoNasDuasListas)
    .meta({ minProperties: 2 });
}
