import { z } from 'zod';
import { PaginacaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Teto técnico do texto de busca. */
const TAMANHO_MAXIMO_BUSCA = 100;

/** Filtro por papel: quem é cliente e fornecedor aparece nos dois. */
export const PAPEIS_DA_PESSOA = ['cliente', 'fornecedor'] as const;
export type PapelDaPessoa = (typeof PAPEIS_DA_PESSOA)[number];

/** `GET /pessoas?busca=&papel=&ativo=&cursor=&limite=`: sem filtro, todas. */
export interface EntradaListarPessoas {
  readonly cursor?: string | undefined;
  readonly limite: number;
  /** Parte do nome, do nome fantasia ou do documento (com ou sem máscara). */
  readonly busca?: string | undefined;
  readonly papel?: PapelDaPessoa | undefined;
  readonly ativo?: boolean | undefined;
}

export class ListarPessoasValidator extends ValidadorEntrada<EntradaListarPessoas> {
  protected readonly schema = z
    .object({
      ...PaginacaoSchema.shape,
      busca: z
        .string()
        .trim()
        .min(1)
        .max(TAMANHO_MAXIMO_BUSCA)
        .optional()
        .describe('Parte do nome, do nome fantasia ou do documento (com ou sem máscara)'),
      papel: z.enum(PAPEIS_DA_PESSOA).optional().describe('Quem é cliente e fornecedor aparece nos dois'),
      ativo: z
        .enum(['true', 'false'])
        .optional()
        .transform((valor) => (valor === undefined ? undefined : valor === 'true'))
        .describe('Sem o filtro, ativas e inativas'),
    })
    .strict();
}
