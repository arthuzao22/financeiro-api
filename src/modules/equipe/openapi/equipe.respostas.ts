import { z } from 'zod';
import { PAPEIS, PERMISSOES_DA_EMPRESA } from '../../../domain/permissoes/catalogo.js';
import { ACOES_DO_MEMBRO, type MembroDto } from '../mappers/membro.mapper.js';
import { STATUS_DO_MEMBRO } from '../repositories/equipe.repository.js';

// Resposta de /equipe para o contrato. O `satisfies` quebra a compilação se o mapper passar a
// devolver um campo obrigatório que o contrato não descreve.

export const MembroSchema = z.object({
  id: z.uuid().describe('Id do vínculo (organizacao_usuarios.id): o :id das rotas da equipe'),
  usuarioId: z.uuid().nullable().describe('null enquanto o vínculo está convidado'),
  nome: z.string().nullable().describe('null enquanto o vínculo está convidado'),
  email: z
    .string()
    .nullable()
    .describe('No convidado, o e-mail convidado (em minúsculas); null só se a conta não for legível'),
  papel: z.enum(PAPEIS),
  status: z.enum(STATUS_DO_MEMBRO),
  permissoesExtra: z.array(z.enum(PERMISSOES_DA_EMPRESA)),
  permissoesNegadas: z.array(z.enum(PERMISSOES_DA_EMPRESA)),
  versao: z.number().int().describe('Enviada de volta em PATCH, suspender e reativar (trava otimista)'),
  criadoEm: z.iso.datetime(),
  acoesPermitidas: z
    .array(z.enum(ACOES_DO_MEMBRO))
    .describe('Vazia no próprio vínculo. Não considera a regra do último admin (422 ultimo_admin)'),
}) satisfies z.ZodType<MembroDto>;
