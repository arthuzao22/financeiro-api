import { z } from 'zod';
import { MODULOS, MODULOS_CONTRATAVEIS } from '../../../domain/permissoes/modulos.js';
import type { AssinaturaDaOrganizacaoDto } from '../mappers/assinatura-da-organizacao.mapper.js';
import type {
  AssinaturaDaPlataformaDto,
  AssinaturasDoTitularDto,
} from '../mappers/assinatura-da-plataforma.mapper.js';
import {
  DIA_DE_VENCIMENTO_MAXIMO,
  DIA_DE_VENCIMENTO_MINIMO,
} from '../validators/nova-assinatura.validator.js';

// Respostas das assinaturas (S2.6) para o contrato. O `satisfies` quebra a compilação se o mapper
// passar a devolver um campo obrigatório que o contrato não descreve.

const TitularSchema = z.enum(['empresa', 'grupo']).describe('Quem assina: a empresa ou o grupo econômico');

const PlanoResumidoSchema = z.object({ id: z.uuid(), codigo: z.string(), nome: z.string() });

export const AssinaturaDaPlataformaSchema = z.object({
  id: z.uuid(),
  titular: TitularSchema,
  organizacaoId: z.uuid().nullable().describe('A empresa titular (nulo quando o titular é o grupo)'),
  grupoId: z.uuid().nullable().describe('O grupo titular (nulo quando o titular é a empresa)'),
  plano: PlanoResumidoSchema,
  mensalidade: z.string().describe('String decimal com 2 casas ("199.90")'),
  diaVencimento: z.number().int().min(DIA_DE_VENCIMENTO_MINIMO).max(DIA_DE_VENCIMENTO_MAXIMO),
  modulosExtra: z.array(z.enum(MODULOS_CONTRATAVEIS)).describe('Contratáveis além dos do plano'),
  vigenteDe: z.iso.date(),
  vigenteAte: z.iso.date().nullable().describe('Último dia (incluído); nulo = em aberto'),
  observacoes: z.string().nullable().describe('Anotação interna da plataforma'),
  criadaPor: z.uuid(),
  versao: z.number().int(),
  criadoEm: z.iso.datetime(),
  atualizadoEm: z.iso.datetime(),
}) satisfies z.ZodType<AssinaturaDaPlataformaDto>;

export const AssinaturasDoTitularSchema = z.object({
  vigente: AssinaturaDaPlataformaSchema.nullable().describe('A que cobre hoje, no fuso do titular'),
  historico: z.array(AssinaturaDaPlataformaSchema).describe('Todas, por vigenteDe decrescente'),
}) satisfies z.ZodType<AssinaturasDoTitularDto>;

export const AssinaturaDaOrganizacaoSchema = z.object({
  assinatura: z
    .object({
      titular: TitularSchema,
      plano: PlanoResumidoSchema,
      modulos: z.array(z.enum(MODULOS)).describe('Módulos ativos na empresa, na ordem do catálogo'),
      vigenteDe: z.iso.date(),
      vigenteAte: z.iso.date().nullable(),
      mensalidade: z.string().optional().describe('Só quando a titular é a própria empresa'),
      diaVencimento: z.number().int().optional().describe('Só quando a titular é a própria empresa'),
    })
    .nullable()
    .describe('A assinatura que cobre a empresa hoje (a do grupo, se houver vigente; senão a própria)'),
}) satisfies z.ZodType<AssinaturaDaOrganizacaoDto>;
