import { z } from 'zod';
import { PAPEIS } from '../../../domain/permissoes/catalogo.js';
import { STATUS_DO_MEMBRO } from '../../equipe/repositories/equipe.repository.js';
import type { ArquivoDeSuporteDto, MembroDeSuporteDto } from '../mappers/suporte.mapper.js';

// Respostas de /plataforma/suporte para o contrato. O `satisfies` quebra a compilação se o mapper
// passar a devolver um campo obrigatório que o contrato não descreve.

export const MembroDeSuporteSchema = z.object({
  id: z.uuid().describe('Id do vínculo'),
  nome: z.string(),
  email: z.string(),
  papel: z.enum(PAPEIS),
  status: z.enum(STATUS_DO_MEMBRO),
  criadoEm: z.iso.datetime(),
}) satisfies z.ZodType<MembroDeSuporteDto>;

export const ArquivoDeSuporteSchema = z.object({
  id: z.uuid(),
  categoria: z.string(),
  mime: z.string(),
  tamanhoBytes: z.number().int(),
  enviadoPor: z.uuid().nullable().describe('Usuário que enviou (null: sistema)'),
  confirmado: z.boolean(),
  confirmadoEm: z.iso.datetime().nullable(),
  criadoEm: z.iso.datetime(),
}) satisfies z.ZodType<ArquivoDeSuporteDto>;
