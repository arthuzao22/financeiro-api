import { z } from 'zod';
import {
  ACOES_DA_ORGANIZACAO,
  STATUS_DA_ORGANIZACAO,
} from '../../../domain/organizacoes/maquina-da-organizacao.js';
import type { GrupoDetalhadoDto, GrupoDto } from '../mappers/grupo.mapper.js';
import type { OrganizacaoDaPlataformaDto } from '../mappers/organizacao-da-plataforma.mapper.js';
import { STATUS_DO_GESTOR, STATUS_DO_GRUPO } from '../repositories/grupos.repository.js';

// Respostas de /plataforma/organizacoes e /plataforma/grupos para o contrato. O `satisfies`
// quebra a compilação se o mapper passar a devolver um campo obrigatório que o contrato não descreve.

export const OrganizacaoDaPlataformaSchema = z.object({
  id: z.uuid(),
  razaoSocial: z.string(),
  nomeFantasia: z.string(),
  documento: z.string().describe('CPF ou CNPJ normalizado, sempre em claro (só o admin da plataforma lê)'),
  email: z.string().nullable(),
  telefone: z.string().nullable(),
  cep: z.string().nullable(),
  logradouro: z.string().nullable(),
  numero: z.string().nullable(),
  complemento: z.string().nullable(),
  bairro: z.string().nullable(),
  cidade: z.string().nullable(),
  uf: z.string().nullable(),
  fuso: z.string(),
  status: z.enum(STATUS_DA_ORGANIZACAO),
  grupoId: z.uuid().nullable(),
  origemCadastro: z.enum(['plataforma', 'auto']),
  aprovadoPor: z.uuid().nullable().describe('Admin da plataforma que aprovou (ou criou) a empresa'),
  aprovadoEm: z.iso.datetime().nullable(),
  cadastroConfirmado: z
    .boolean()
    .describe(
      'Autocadastro (origem auto): o e-mail do admin de origem (primeiro vínculo) já foi verificado ' +
        'pelo link. Sem isso, aprovar responde 422 cadastro_nao_confirmado. Origem plataforma: sempre true',
    ),
  versao: z.number().int().describe('Enviada de volta em aprovar, rejeitar, suspender e reativar'),
  criadoEm: z.iso.datetime(),
  atualizadoEm: z.iso.datetime(),
  acoesPermitidas: z
    .array(z.enum(ACOES_DA_ORGANIZACAO))
    .describe('Ações válidas no estado atual (rejeitada é terminal: lista vazia)'),
}) satisfies z.ZodType<OrganizacaoDaPlataformaDto>;

export const GrupoSchema = z.object({
  id: z.uuid(),
  nome: z.string(),
  titularOrganizacaoId: z.uuid().nullable().describe('Nulo só em grupo inativo'),
  status: z.enum(STATUS_DO_GRUPO),
  versao: z.number().int(),
  criadoEm: z.iso.datetime(),
  atualizadoEm: z.iso.datetime(),
}) satisfies z.ZodType<GrupoDto>;

export const GrupoDetalhadoSchema = GrupoSchema.extend({
  empresas: z
    .array(
      z.object({
        id: z.uuid(),
        razaoSocial: z.string(),
        nomeFantasia: z.string(),
        status: z.enum(STATUS_DA_ORGANIZACAO),
        titular: z.boolean(),
      }),
    )
    .describe('Empresas do grupo, por razão social'),
  gestores: z
    .array(
      z.object({
        usuarioId: z.uuid(),
        nome: z.string(),
        email: z.string(),
        status: z.enum(STATUS_DO_GESTOR).describe('suspenso = destituído'),
        desde: z.iso.datetime(),
      }),
    )
    .describe('Gestores do grupo (ativos e destituídos), por nome'),
}) satisfies z.ZodType<GrupoDetalhadoDto>;
