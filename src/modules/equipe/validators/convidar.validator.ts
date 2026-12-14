import { z } from 'zod';
import { PAPEIS, type Papel, type PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';
import { EmailDeEntradaSchema, textoDeCadastro } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { ListaDePermissoesSchema, semPermissaoNasDuasListas } from './permissoes-do-membro.js';

/** Mesmo teto dos nomes de cadastro (S1.6). */
const TAMANHO_MAXIMO_NOME = 150;

/** `POST /equipe/convites` (D32 (a)). Extras e negadas ausentes = listas vazias. */
export interface EntradaConvidar {
  readonly email: string;
  /** Nome da conta nova; ignorado se o e-mail já tem conta na plataforma. */
  readonly nome: string;
  readonly papel: Papel;
  readonly permissoesExtra: readonly PermissaoDaEmpresa[];
  readonly permissoesNegadas: readonly PermissaoDaEmpresa[];
}

export class ConvidarValidator extends ValidadorEntrada<EntradaConvidar> {
  protected readonly schema = z
    .object({
      email: EmailDeEntradaSchema,
      nome: textoDeCadastro(TAMANHO_MAXIMO_NOME),
      papel: z.enum(PAPEIS),
      permissoesExtra: ListaDePermissoesSchema.default([]),
      permissoesNegadas: ListaDePermissoesSchema.default([]),
    })
    .strict()
    .superRefine(semPermissaoNasDuasListas);
}
