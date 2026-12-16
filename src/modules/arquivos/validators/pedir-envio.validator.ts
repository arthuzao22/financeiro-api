import { z } from 'zod';
import {
  CATEGORIAS_ARQUIVO,
  MIMES_ACEITOS,
  TAMANHO_MAXIMO_BYTES,
} from '../../../domain/arquivos/politica-de-arquivos.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

const TAMANHO_MAXIMO_NOME = 255;

/**
 * O tamanho declarado vira o teto do envio (o storage recusa um arquivo maior) e é conferido na
 * confirmação. Tipo e tamanho por categoria são da política (422); aqui só o formato (400).
 */
const Esquema = z
  .object({
    categoria: z.enum(CATEGORIAS_ARQUIVO),
    mime: z.enum(MIMES_ACEITOS),
    tamanhoBytes: z.number().int().positive().max(TAMANHO_MAXIMO_BYTES),
    nome: z
      .string()
      .trim()
      .min(1)
      .max(TAMANHO_MAXIMO_NOME)
      .optional()
      .describe('Só para exibição no cliente: não é guardado nem entra na chave do storage'),
  })
  .strict();
export type EntradaPedirEnvio = z.infer<typeof Esquema>;

export class PedirEnvioValidator extends ValidadorEntrada<EntradaPedirEnvio> {
  protected readonly schema = Esquema;
}
