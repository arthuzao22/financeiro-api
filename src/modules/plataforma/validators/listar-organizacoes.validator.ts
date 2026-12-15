import { z } from 'zod';
import {
  STATUS_DA_ORGANIZACAO,
  type StatusDaOrganizacao,
} from '../../../domain/organizacoes/maquina-da-organizacao.js';
import { PaginacaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Teto técnico do texto de busca. */
const TAMANHO_MAXIMO_BUSCA = 100;

/** `GET /plataforma/organizacoes?status=&busca=&cursor=&limite=`. */
export interface EntradaListarOrganizacoes {
  readonly cursor?: string | undefined;
  readonly limite: number;
  readonly status?: StatusDaOrganizacao | undefined;
  /** Parte da razão social, do nome fantasia ou do documento (com ou sem máscara). */
  readonly busca?: string | undefined;
}

export class ListarOrganizacoesValidator extends ValidadorEntrada<EntradaListarOrganizacoes> {
  protected readonly schema = z
    .object({
      ...PaginacaoSchema.shape,
      status: z.enum(STATUS_DA_ORGANIZACAO).optional(),
      busca: z
        .string()
        .trim()
        .min(1)
        .max(TAMANHO_MAXIMO_BUSCA)
        .optional()
        .describe('Parte da razão social, do nome fantasia ou do documento'),
    })
    .strict();
}
