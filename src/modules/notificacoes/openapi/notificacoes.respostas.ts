import { z } from 'zod';
import type { NotificacaoDto } from '../mappers/notificacao.mapper.js';

// Respostas de /notificacoes para o contrato. O `satisfies` quebra a compilação se o mapper passar
// a devolver um campo obrigatório que o contrato não descreve.

export const NotificacaoSchema = z.object({
  id: z.uuid(),
  tipo: z.string().describe('snake_case (ex.: cadastro_confirmado); o painel escolhe ícone e link por ele'),
  titulo: z.string(),
  corpo: z.string().nullable().describe('Texto puro: mostre só como texto, nunca como HTML'),
  dados: z.record(z.string(), z.string()).describe('Ids e textos curtos do aviso (ex.: organizacaoId)'),
  organizacaoId: z.uuid().nullable().describe('null: notificação sem empresa'),
  criadaEm: z.iso.datetime(),
  lidaEm: z.iso.datetime().nullable().describe('null: não lida. Marcar de novo não muda o valor'),
}) satisfies z.ZodType<NotificacaoDto>;

export const ContagemSchema = z.object({
  naoLidas: z.number().int().describe('Não lidas do usuário: as sem empresa e as da empresa ativa'),
});

export const MarcadasSchema = z.object({
  marcadas: z.number().int().describe('Quantas passaram a lidas agora (0 se já estavam)'),
});
