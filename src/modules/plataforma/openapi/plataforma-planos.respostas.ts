import { z } from 'zod';
import { MODULOS_CONTRATAVEIS } from '../../../domain/permissoes/modulos.js';
import type { PlanoDto } from '../mappers/plano.mapper.js';

// Resposta de /plataforma/planos para o contrato. O `satisfies` quebra a compilação se o mapper
// passar a devolver um campo obrigatório que o contrato não descreve.

export const PlanoSchema = z.object({
  id: z.uuid(),
  codigo: z.string().describe('Código estável do plano (não muda)'),
  nome: z.string(),
  mensalidade: z.string().describe('Mensalidade de tabela, string decimal com 2 casas ("199.90")'),
  ativo: z.boolean().describe('Inativo não aceita assinatura nova; as vigentes seguem'),
  modulos: z
    .array(z.enum(MODULOS_CONTRATAVEIS))
    .describe('Contratáveis incluídos, na ordem do catálogo; os sempre ativos não aparecem'),
  versao: z.number().int().describe('Enviada de volta no PATCH (trava otimista)'),
  criadoEm: z.iso.datetime(),
  atualizadoEm: z.iso.datetime(),
}) satisfies z.ZodType<PlanoDto>;
