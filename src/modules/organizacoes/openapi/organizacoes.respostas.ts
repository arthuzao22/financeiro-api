import { z } from 'zod';
import type { OrganizacaoDto } from '../mappers/organizacao.mapper.js';

// Resposta de /organizacao para o contrato. O `satisfies` quebra a compilação se o mapper passar a
// devolver um campo obrigatório que o contrato não descreve.

export const OrganizacaoSchema = z.object({
  id: z.uuid(),
  razaoSocial: z.string(),
  nomeFantasia: z.string(),
  documento: z
    .string()
    .describe(
      'CPF (11 dígitos) ou CNPJ (12 letras ou dígitos + 2 DV), normalizado; só a plataforma muda. ' +
        'CNPJ sempre em claro; CPF em claro só com organizacao.gerenciar, senão mascarado ' +
        '("***.982.247-**") (D31)',
    ),
  email: z.string().nullable(),
  telefone: z.string().nullable(),
  cep: z.string().nullable().describe('Só os 8 dígitos'),
  logradouro: z.string().nullable(),
  numero: z.string().nullable(),
  complemento: z.string().nullable(),
  bairro: z.string().nullable(),
  cidade: z.string().nullable(),
  uf: z.string().nullable(),
  fuso: z.string().describe('Fuso IANA em que as datas de negócio da empresa viram dia'),
  status: z.enum(['pendente', 'ativa', 'suspensa', 'rejeitada']).describe('Só a plataforma muda'),
  grupoId: z.uuid().nullable().describe('Grupo econômico (null se avulsa); só a plataforma muda'),
  versao: z.number().int(),
}) satisfies z.ZodType<OrganizacaoDto>;
