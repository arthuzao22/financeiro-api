import { z } from 'zod';
import { PAPEIS, PAPEIS_DO_GRUPO, PERMISSOES } from '../../../domain/permissoes/catalogo.js';
import { MODULOS } from '../../../domain/permissoes/modulos.js';
import type { MeComCsrfDto, MeDto } from '../mappers/me.mapper.js';

// Respostas de /auth para o contrato. O `satisfies` quebra a compilação se o mapper passar a
// devolver um campo obrigatório que o contrato não descreve.

const VinculoDeEmpresaSchema = z.object({
  organizacaoId: z.uuid(),
  nome: z.string().describe('Nome fantasia'),
  papel: z.enum(PAPEIS),
  grupoId: z.uuid().nullable().describe('Grupo econômico da empresa (null se avulsa)'),
});

const VinculoDeGrupoSchema = z.object({
  grupoId: z.uuid(),
  nome: z.string(),
  papel: z.enum(PAPEIS_DO_GRUPO),
});

export const MeSchema = z.object({
  usuario: z.object({
    id: z.uuid(),
    nome: z.string(),
    email: z.email(),
    adminPlataforma: z.boolean(),
  }),
  organizacaoAtiva: VinculoDeEmpresaSchema.extend({
    permissoes: z
      .array(z.enum(PERMISSOES))
      .describe(
        'Efetivas: (papel + extras − negadas, e as do grupo se a empresa for do grupo do usuário) ' +
          '∩ permissões dos módulos ativos',
      ),
    modulos: z
      .array(z.enum(MODULOS))
      .describe(
        'Módulos ativos da empresa, na ordem do catálogo: os sempre ativos (nucleo, contas_a_pagar, ' +
          'contas_a_receber, relatorios, auditoria) + os do plano da assinatura que a cobre (a do ' +
          'grupo, se houver vigente; senão a própria) + os extras dela (RN-23). Sem assinatura ' +
          'vigente, só os sempre ativos. O módulo fora da lista responde 403 modulo_inativo',
      ),
  })
    .nullable()
    .describe('Null sem vínculo ativo em empresa ativa'),
  vinculos: z.array(VinculoDeEmpresaSchema).describe('Só vínculos ativos em empresas ativas (sem convites)'),
  grupos: z.array(VinculoDeGrupoSchema).describe('Vínculos ativos com grupos ativos'),
}) satisfies z.ZodType<MeDto>;

export const MeComCsrfSchema = MeSchema.extend({
  csrfToken: z.string().describe('Enviar no header X-CSRF-Token nas mutações (também no cookie csrf)'),
}) satisfies z.ZodType<MeComCsrfDto>;

export const SaiuSchema = z.object({ saiu: z.literal(true) });

export const SolicitadoSchema = z.object({
  solicitado: z
    .literal(true)
    .describe('Sempre true, exista o e-mail ou não; o link (se houver conta ativa) chega por e-mail'),
});

export const SenhaAlteradaSchema = z.object({ senhaAlterada: z.literal(true) });

export const ConviteAceitoSchema = z.object({
  conviteAceito: z.literal(true),
  organizacaoId: z.uuid().describe('Empresa do convite; o vínculo passou a ativo'),
});
