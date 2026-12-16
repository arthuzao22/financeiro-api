import { z } from 'zod';
import { ACOES_DO_CENTRO_DE_CUSTO, type CentroDeCustoDto } from '../mappers/centro-de-custo.mapper.js';

// Resposta de /centros-custo para o contrato. O `satisfies` quebra a compilação se o mapper passar a
// devolver um campo obrigatório que o contrato não descreve.

export const CentroCustoSchema = z.object({
  id: z.uuid(),
  codigo: z.string(),
  nome: z.string(),
  paiId: z.uuid().nullable().describe('null na raiz'),
  nivel: z.number().int().describe('Profundidade na árvore (raiz = 1)'),
  ativo: z.boolean(),
  versao: z.number().int().describe('Enviada de volta nas escritas (trava otimista)'),
  acoesPermitidas: z
    .array(z.enum(ACOES_DO_CENTRO_DE_CUSTO))
    .describe('Pela situação; vazia sem cadastros.gerenciar'),
}) satisfies z.ZodType<CentroDeCustoDto>;
