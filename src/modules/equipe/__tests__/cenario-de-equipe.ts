import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { z } from 'zod';
import { PoliticaDeTokenSenha } from '../../../domain/autenticacao/politica-de-token-senha.js';
import type { Papel, PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { SessaoWeb, StatusEmpresa } from '../../auth/__tests__/cenario-de-auth.js';
import { banco, criarEmpresa, criarUsuario, entrar } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { CartasDeEmail } from '../../auth/emails/cartas-de-email.js';
import { EmailDeConvite } from '../../auth/jobs/email-de-convite.js';
import { TokensSenhaRepository } from '../../auth/repositories/tokens-senha.repository.js';
import { UsuariosRepository } from '../../auth/repositories/usuarios.repository.js';
import { VinculosRepository } from '../../auth/repositories/vinculos.repository.js';
import { EmissorDeTokenSenha } from '../../auth/services/emissor-de-token-senha.js';
import { MembroSchema } from '../openapi/equipe.respostas.js';

/**
 * Cenários da S1.7 (/equipe) no Postgres real. Cada teste cria a própria empresa, o ator e os
 * membros (`comSistema`, como a plataforma faria) e nunca conta linhas globais.
 */

export const ROTA = '/api/v1/equipe';

export type StatusDoVinculo = 'convidado' | 'ativo' | 'suspenso';

/** Corpo de sucesso validado pelo contrato, sem campo a mais (DTO). */
export const MembroResposta = z.object({ dados: MembroSchema.strict() }).strict();
export const ListaResposta = z
  .object({
    dados: z.array(MembroSchema.strict()),
    meta: z.object({ proximoCursor: z.string().nullable() }).strict(),
  })
  .strict();

export type Membro = z.infer<typeof MembroSchema>;

export interface OpcoesDoMembro {
  readonly papel?: Papel;
  readonly status?: StatusDoVinculo;
  readonly extras?: PermissaoDaEmpresa[];
  readonly negadas?: PermissaoDaEmpresa[];
  readonly ativo?: boolean;
  readonly senhaHash?: string;
}

export interface MembroDeTeste {
  readonly vinculoId: string;
  readonly usuarioId: string;
  readonly email: string;
}

/** Vínculo gravado direto (sem auditoria); devolve o id do vínculo. */
export async function gravarVinculo(
  organizacaoId: string,
  usuarioId: string,
  opcoes: OpcoesDoMembro = {},
): Promise<string> {
  const id = novoUuidV7();
  await banco.comSistema(async (tx) =>
    tx.organizacaoUsuario.createMany({
      data: [
        {
          id,
          organizacaoId,
          usuarioId,
          papel: opcoes.papel ?? 'operador',
          status: opcoes.status ?? 'ativo',
          permissoesExtra: opcoes.extras ?? [],
          permissoesNegadas: opcoes.negadas ?? [],
        },
      ],
    }),
  );
  return id;
}

/** Usuário novo com vínculo na empresa. */
export async function criarMembro(
  organizacaoId: string,
  opcoes: OpcoesDoMembro = {},
): Promise<MembroDeTeste> {
  const usuario = await criarUsuario({
    ...(opcoes.ativo === undefined ? {} : { ativo: opcoes.ativo }),
    ...(opcoes.senhaHash === undefined ? {} : { senhaHash: opcoes.senhaHash }),
  });
  const vinculoId = await gravarVinculo(organizacaoId, usuario.id, opcoes);
  return { vinculoId, usuarioId: usuario.id, email: usuario.email };
}

export interface CenarioDeEquipe {
  readonly empresa: string;
  readonly ator: MembroDeTeste;
  readonly sessao: SessaoWeb;
}

export interface OpcoesDoCenario extends OpcoesDoMembro {
  readonly nomeDaEmpresa?: string;
  readonly statusDaEmpresa?: StatusEmpresa;
}

/** Empresa nova + ator com o vínculo pedido (padrão admin_empresa ativo) + login. */
export async function cenario(app: Express, opcoes: OpcoesDoCenario = {}): Promise<CenarioDeEquipe> {
  const empresa = await criarEmpresa({ nome: opcoes.nomeDaEmpresa ?? 'Padaria' });
  const ator = await criarMembro(empresa, { papel: 'admin_empresa', ...opcoes });
  const sessao = await entrar(app, ator.email);
  return { empresa, ator, sessao };
}

export function emailNovo(): string {
  return `convidado-${novoUuidV7()}@teste.local`;
}

export async function listar(app: Express, sessao: SessaoWeb, query: object = {}): Promise<Response> {
  return request(app)
    .get(ROTA)
    .query(query)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf);
}

export interface Pedido {
  readonly sessao: SessaoWeb;
  readonly corpo: object;
  /** Padrão: chave nova a cada pedido. */
  readonly chave?: string;
}

export type Metodo = 'get' | 'post' | 'patch';

/** A requisição do método dado, sem cabeçalho. */
export function requisicao(app: Express, metodo: Metodo, caminho: string): request.Test {
  const cliente = request(app);
  const porMetodo: Record<Metodo, () => request.Test> = {
    get: () => cliente.get(caminho),
    post: () => cliente.post(caminho),
    patch: () => cliente.patch(caminho),
  };
  return porMetodo[metodo]();
}

function escrita(teste: request.Test, pedido: Pedido): request.Test {
  return teste
    .set('Cookie', `sid=${pedido.sessao.sid}`)
    .set('X-CSRF-Token', pedido.sessao.csrf)
    .set('Idempotency-Key', pedido.chave ?? novaChave('equipe'));
}

export async function convidar(app: Express, pedido: Pedido): Promise<Response> {
  return escrita(request(app).post(`${ROTA}/convites`), pedido).send(pedido.corpo);
}

export async function alterar(app: Express, id: string, pedido: Pedido): Promise<Response> {
  return escrita(request(app).patch(`${ROTA}/${id}`), pedido).send(pedido.corpo);
}

export async function suspender(app: Express, id: string, pedido: Pedido): Promise<Response> {
  return escrita(request(app).post(`${ROTA}/${id}/suspender`), pedido).send(pedido.corpo);
}

export async function reativar(app: Express, id: string, pedido: Pedido): Promise<Response> {
  return escrita(request(app).post(`${ROTA}/${id}/reativar`), pedido).send(pedido.corpo);
}

export function membroDe(resposta: Response): Membro {
  return MembroResposta.parse(resposta.body).dados;
}

export function listaDe(resposta: Response): z.infer<typeof ListaResposta> {
  return ListaResposta.parse(resposta.body);
}

export interface LinhaDoVinculo {
  readonly id: string;
  readonly usuarioId: string;
  readonly organizacaoId: string;
  readonly papel: string;
  readonly status: string;
  readonly permissoesExtra: string[];
  readonly permissoesNegadas: string[];
  readonly versao: number;
}

const SELECAO_VINCULO = {
  id: true,
  usuarioId: true,
  organizacaoId: true,
  papel: true,
  status: true,
  permissoesExtra: true,
  permissoesNegadas: true,
  versao: true,
} as const;

export async function linhaDoVinculo(id: string): Promise<LinhaDoVinculo> {
  return banco.comSistema(async (tx) =>
    tx.organizacaoUsuario.findUniqueOrThrow({ where: { id }, select: SELECAO_VINCULO }),
  );
}

export async function vinculoDoUsuario(
  organizacaoId: string,
  usuarioId: string,
): Promise<LinhaDoVinculo | null> {
  return banco.comSistema(async (tx) =>
    tx.organizacaoUsuario.findFirst({ where: { organizacaoId, usuarioId }, select: SELECAO_VINCULO }),
  );
}

export interface ContaDeTeste {
  readonly id: string;
  readonly nome: string;
  readonly senhaHash: string;
  readonly ativo: boolean;
}

export async function contaPeloEmail(email: string): Promise<ContaDeTeste | null> {
  return banco.comSistema(async (tx) =>
    tx.usuario.findFirst({
      where: { email },
      select: { id: true, nome: true, senhaHash: true, ativo: true },
    }),
  );
}

export interface AuditoriaDoVinculo {
  readonly organizacaoId: string | null;
  readonly usuarioId: string | null;
  readonly acao: string;
  readonly entidadeTipo: string;
  readonly antes: unknown;
  readonly depois: unknown;
}

/** Auditoria `equipe.*` do vínculo, na ordem em que foi gravada. */
export async function auditoriasDoVinculo(vinculoId: string, acao?: string): Promise<AuditoriaDoVinculo[]> {
  return banco.comSistema(async (tx) =>
    tx.auditoriaLog.findMany({
      where: { entidadeId: vinculoId, ...(acao === undefined ? {} : { acao }) },
      orderBy: { id: 'asc' },
      select: {
        organizacaoId: true,
        usuarioId: true,
        acao: true,
        entidadeTipo: true,
        antes: true,
        depois: true,
      },
    }),
  );
}

/** Auditorias `equipe.convidar` gravadas direto (para o teto de 30 por hora da empresa). */
export async function gravarConvitesNaAuditoria(organizacaoId: string, quantos: number): Promise<void> {
  const data = Array.from({ length: quantos }, () => ({
    organizacaoId,
    acao: 'equipe.convidar',
    entidadeTipo: 'organizacao_usuario',
    entidadeId: novoUuidV7(),
  }));
  await banco.comSistema(async (tx) => tx.auditoriaLog.createMany({ data }));
}

export async function contarAdminsAtivos(organizacaoId: string): Promise<number> {
  return banco.comSistema(async (tx) =>
    tx.organizacaoUsuario.count({ where: { organizacaoId, status: 'ativo', papel: 'admin_empresa' } }),
  );
}

/** Auditoria de convite ou reenvio gravada direto, com o instante dado (ritmo do reenvio). */
export async function gravarHistoricoDoConvite(
  organizacaoId: string,
  vinculoId: string,
  registros: readonly { readonly acao: string; readonly minutosAtras: number }[],
): Promise<void> {
  const agora = Date.now();
  const data = registros.map((registro) => ({
    organizacaoId,
    acao: registro.acao,
    entidadeTipo: 'organizacao_usuario',
    entidadeId: vinculoId,
    createdAt: new Date(agora - registro.minutosAtras * 60_000),
  }));
  await banco.comSistema(async (tx) => tx.auditoriaLog.createMany({ data }));
}

const ORIGEM_DO_PAINEL = 'http://painel.teste.local';

/** Cartas com os prazos de produção (48 h no convite). */
export const cartas = new CartasDeEmail(ORIGEM_DO_PAINEL, {
  redefinicaoMinutos: 30,
  conviteHoras: 48,
  verificacaoHoras: 48,
  bloqueioMinutos: 15,
  falhasParaBloquear: 5,
});

/** O preparador do worker com as peças reais (o mesmo de `montarEmails`). */
export function montarEmailDeConvite(): EmailDeConvite {
  const politica = new PoliticaDeTokenSenha();
  const tokens = new TokensSenhaRepository();
  return new EmailDeConvite({
    banco,
    usuarios: new UsuariosRepository(),
    vinculos: new VinculosRepository(),
    tokens,
    emissor: new EmissorDeTokenSenha(tokens, politica),
    politica,
    cartas,
  });
}
