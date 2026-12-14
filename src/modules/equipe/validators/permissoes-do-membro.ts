import { z } from 'zod';
import { PERMISSOES_DA_EMPRESA, type PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';

function semRepeticao(lista: readonly string[]): boolean {
  return new Set(lista).size === lista.length;
}

/**
 * Extras ou negadas de um vínculo com a empresa (D32 (f)): só permissões de empresa do catálogo
 * (`grupo.*` e texto desconhecido = 400), sem repetição. Extra que o papel já tem é aceita como
 * veio (inofensiva: o `Ator` junta papel + extras − negadas).
 */
export const ListaDePermissoesSchema = z
  .array(z.enum(PERMISSOES_DA_EMPRESA))
  .max(PERMISSOES_DA_EMPRESA.length)
  .refine(semRepeticao, 'Permissão repetida na lista')
  .meta({ uniqueItems: true });

export interface ListasDePermissoes {
  readonly permissoesExtra?: readonly PermissaoDaEmpresa[] | undefined;
  readonly permissoesNegadas?: readonly PermissaoDaEmpresa[] | undefined;
}

/** A mesma permissão nas duas listas (as duas presentes); vazio se não há. */
export function permissoesNasDuasListas(listas: ListasDePermissoes): PermissaoDaEmpresa[] {
  const negadas = new Set(listas.permissoesNegadas ?? []);
  return (listas.permissoesExtra ?? []).filter((permissao) => negadas.has(permissao));
}

/** Refinamento do corpo: a mesma permissão não pode ser extra e negada ao mesmo tempo (400). */
export function semPermissaoNasDuasListas(listas: ListasDePermissoes, contexto: z.RefinementCtx): void {
  const repetidas = permissoesNasDuasListas(listas);
  if (repetidas.length === 0) return;
  contexto.addIssue({
    code: 'custom',
    message: `Permissão extra e negada ao mesmo tempo: ${repetidas.join(', ')}`,
    path: ['permissoesNegadas'],
  });
}

/**
 * Sem repetição e na ordem do catálogo: a mesma lista em outra ordem não conta como mudança e é
 * gravada sempre igual.
 */
export function normalizarPermissoes(lista: readonly PermissaoDaEmpresa[]): PermissaoDaEmpresa[] {
  const presentes = new Set(lista);
  return PERMISSOES_DA_EMPRESA.filter((permissao) => presentes.has(permissao));
}
