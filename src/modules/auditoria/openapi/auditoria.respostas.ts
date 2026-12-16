import { z } from 'zod';
import type { RegistroDeAuditoriaDto } from '../mappers/registro-de-auditoria.mapper.js';

// Respostas de /plataforma/auditoria para o contrato. O `satisfies` quebra a compilação se o mapper
// passar a devolver um campo obrigatório que o contrato não descreve.

export const RegistroDeAuditoriaSchema = z.object({
  id: z.string().describe('Id do registro (inteiro em texto)'),
  organizacao: z
    .object({ id: z.uuid(), nome: z.string().describe('Nome fantasia') })
    .nullable()
    .describe('null: ação sem empresa (login, plataforma)'),
  usuario: z
    .object({ id: z.uuid(), nome: z.string(), email: z.string() })
    .nullable()
    .describe('null: ação do sistema'),
  acao: z.string().describe('Ex.: plataforma.organizacao.aprovada, equipe.convidar'),
  entidadeTipo: z.string(),
  entidadeId: z.uuid().nullable(),
  antes: z.json().nullable().describe('Como foi gravado; campos sensíveis já mascarados'),
  depois: z.json().nullable().describe('Como foi gravado; campos sensíveis já mascarados'),
  acessoExcepcional: z.boolean().describe('true: acesso de suporte a dados da empresa'),
  ip: z.string().nullable(),
  requestId: z.string().nullable(),
  criadoEm: z.iso.datetime(),
}) satisfies z.ZodType<RegistroDeAuditoriaDto>;
