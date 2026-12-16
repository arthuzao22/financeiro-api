import { z } from 'zod';
import { PAPEIS, PAPEIS_DO_GRUPO, PERMISSOES } from '../../../domain/permissoes/catalogo.js';
import { MODULOS } from '../../../domain/permissoes/modulos.js';
import { STATUS_DO_CADASTRO } from '../repositories/vinculos.repository.js';
import type { MeComCsrfDto, MeDto } from '../mappers/me.mapper.js';
import type {
  CadastroConfirmadoDto,
  CadastroIniciadoDto,
  CodigosDeRecuperacaoDto,
  SessaoConfirmadaDto,
  SituacaoDoSegundoFatorDto,
} from '../mappers/segundo-fator.mapper.js';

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
  cadastrosEmAnalise: z
    .array(
      z.object({
        organizacaoId: z.uuid(),
        nomeFantasia: z.string(),
        status: z
          .enum(STATUS_DO_CADASTRO)
          .describe('pendente: aguarda a aprovação da Zanart; rejeitada: recusado (terminal)'),
      }),
    )
    .describe(
      'Autocadastros (POST /cadastro) do usuário ainda não liberados, mais recentes primeiro. Enquanto ' +
        'a empresa não é aprovada, organizacaoAtiva sai null e as rotas de empresa respondem 403 ' +
        'sem_organizacao_ativa',
    ),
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

// 2FA (S2.4a, D36). Segredo e códigos em claro só nas respostas que os criam, uma única vez.

export const SituacaoDoSegundoFatorSchema = z.object({
  cadastrado: z.boolean().describe('2FA ativado (cadastro pendente conta como false)'),
  ativadoEm: z.iso.datetime().nullable(),
  codigosRestantes: z.number().int().min(0).describe('Códigos de recuperação ainda não usados'),
  sessaoConfirmada: z.boolean().describe('A sessão atual já confirmou o segundo fator'),
}) satisfies z.ZodType<SituacaoDoSegundoFatorDto>;

export const CadastroIniciadoSchema = z.object({
  segredo: z.string().describe('Segredo TOTP em Base32 (mostrado uma única vez)'),
  otpauthUri: z.string().describe('otpauth://totp/ZFlow:<e-mail>?... para o QR code (uma única vez)'),
}) satisfies z.ZodType<CadastroIniciadoDto>;

const CodigosRecuperacaoSchema = z
  .array(z.string())
  .describe('10 códigos de uso único (xxxxx-xxxxx), mostrados uma única vez; o banco guarda só o hash');

export const CadastroConfirmadoSchema = z.object({
  sessaoConfirmada: z.literal(true),
  codigosRecuperacao: CodigosRecuperacaoSchema,
}) satisfies z.ZodType<CadastroConfirmadoDto>;

export const SessaoConfirmadaSchema = z.object({
  sessaoConfirmada: z.literal(true),
  codigosRestantes: z.number().int().min(0),
}) satisfies z.ZodType<SessaoConfirmadaDto>;

export const CodigosRegeneradosSchema = z.object({
  codigosRecuperacao: CodigosRecuperacaoSchema,
}) satisfies z.ZodType<CodigosDeRecuperacaoDto>;
