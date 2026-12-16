import { z } from 'zod';
import { CATEGORIAS_ARQUIVO, MIMES_ACEITOS } from '../../../domain/arquivos/politica-de-arquivos.js';
import type { ArquivoDto } from '../mappers/arquivo.mapper.js';

// Respostas de /arquivos para o contrato. O `satisfies` quebra a compilação se o mapper passar a
// devolver um campo obrigatório que o contrato não descreve.

export const ArquivoSchema = z.object({
  id: z.uuid(),
  categoria: z.enum(CATEGORIAS_ARQUIVO),
  mime: z.enum(MIMES_ACEITOS),
  tamanhoBytes: z.number().int().describe('O tamanho declarado no pedido (conferido na confirmação)'),
  confirmado: z.boolean().describe('false enquanto o envio ao storage não foi confirmado'),
  confirmadoEm: z.iso.datetime().nullable(),
  criadoEm: z.iso.datetime(),
}) satisfies z.ZodType<ArquivoDto>;

export const UrlTemporariaSchema = z.object({
  url: z.url().describe('URL pré-assinada: não a guarde nem a registre em log'),
  expiraEm: z.iso.datetime(),
});

export const EnvioSchema = z.object({
  arquivo: ArquivoSchema,
  envio: UrlTemporariaSchema.extend({
    metodo: z.literal('PUT'),
    cabecalhos: z
      .record(z.string(), z.string())
      .describe('Mande exatamente estes cabeçalhos, com o arquivo no corpo'),
  }),
});
