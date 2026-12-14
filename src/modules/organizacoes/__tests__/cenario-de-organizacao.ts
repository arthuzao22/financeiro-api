import { randomInt } from 'node:crypto';
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { z } from 'zod';
import type { OpcoesVinculo, SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { banco, criarEmpresa, criarUsuario, entrar, vincular } from '../../auth/__tests__/cenario-de-auth.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { OrganizacaoSchema } from '../openapi/organizacoes.respostas.js';

/**
 * Cenários da S1.6 (/organizacao) no Postgres real. Cada teste cria a própria empresa e o próprio
 * usuário (`criarEmpresa` + `vincular`, em `comSistema`), nunca contando linhas globais.
 */

export const ROTA = '/api/v1/organizacao';

/** Corpo de sucesso validado pelo contrato, sem campo a mais (DTO). */
export const OrganizacaoResposta = z.object({ dados: OrganizacaoSchema.strict() }).strict();

export interface Cenario {
  readonly empresa: string;
  readonly usuarioId: string;
  readonly sessao: SessaoWeb;
}

/** Empresa nova + usuário com o vínculo pedido + login (a empresa fica ativa na sessão). */
export async function cenario(app: Express, opcoes: OpcoesVinculo = {}): Promise<Cenario> {
  const empresa = await criarEmpresa({ nome: 'Loja Centro' });
  const usuario = await criarUsuario();
  await vincular(empresa, usuario.id, opcoes);
  const sessao = await entrar(app, usuario.email);
  return { empresa, usuarioId: usuario.id, sessao };
}

/** Dígito verificador do CPF (módulo 11) sobre os dígitos dados, com pesos decrescentes. */
function dvDoCpf(digitos: readonly number[]): number {
  const soma = digitos.reduce((total, digito, i) => total + digito * (digitos.length + 1 - i), 0);
  const resto = (soma * 10) % 11;
  return resto === 10 ? 0 : resto;
}

/** CPF aleatório com DV válido (único na prática: o documento tem índice único). */
export function novoCpf(): string {
  const base = Array.from({ length: 9 }, () => randomInt(10));
  const primeiro = dvDoCpf(base);
  const segundo = dvDoCpf([...base, primeiro]);
  return [...base, primeiro, segundo].join('');
}

/** O mesmo CPF com o último dígito trocado (DV inválido). */
export function comDvInvalido(cpf: string): string {
  const ultimo = Number(cpf.slice(-1));
  return `${cpf.slice(0, -1)}${String((ultimo + 1) % 10)}`;
}

/** Máscara de `Documento.toString()` para CPF: `***.xxx.xxx-**`. */
export function cpfMascarado(cpf: string): string {
  return `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`;
}

/** Empresa ativa com o documento dado (como a plataforma faria) + usuário vinculado + login. */
export async function cenarioComDocumento(
  app: Express,
  documento: string,
  opcoes: OpcoesVinculo = {},
): Promise<Cenario> {
  const empresa = novoUuidV7();
  await banco.comSistema(
    async (tx) => tx.$executeRaw`
      insert into organizacoes (id, razao_social, nome_fantasia, documento, status, origem_cadastro)
      values (${empresa}::uuid, 'Maria Silva ME', 'Maria', ${documento}, 'ativa', 'plataforma')`,
  );
  const usuario = await criarUsuario();
  await vincular(empresa, usuario.id, opcoes);
  const sessao = await entrar(app, usuario.email);
  return { empresa, usuarioId: usuario.id, sessao };
}

/** Grava o e-mail direto no banco (fora da API), sem subir a versão. */
export async function gravarEmailDireto(organizacaoId: string, email: string): Promise<void> {
  await banco.comSistema(async (tx) =>
    tx.organizacao.updateMany({ where: { id: organizacaoId }, data: { email } }),
  );
}

export async function ler(app: Express, sessao: SessaoWeb): Promise<Response> {
  return request(app).get(ROTA).set('Cookie', `sid=${sessao.sid}`).set('X-CSRF-Token', sessao.csrf);
}

export interface PedidoPatch {
  readonly sessao: SessaoWeb;
  readonly corpo: object;
  /** Padrão: chave nova a cada pedido. */
  readonly chave?: string;
}

export async function alterar(app: Express, pedido: PedidoPatch): Promise<Response> {
  return request(app)
    .patch(ROTA)
    .set('Cookie', `sid=${pedido.sessao.sid}`)
    .set('X-CSRF-Token', pedido.sessao.csrf)
    .set('Idempotency-Key', pedido.chave ?? novaChave('org'))
    .send(pedido.corpo);
}

export function dadosDe(resposta: Response): z.infer<typeof OrganizacaoSchema> {
  return OrganizacaoResposta.parse(resposta.body).dados;
}

export interface LinhaDaOrganizacao {
  readonly razaoSocial: string;
  readonly nomeFantasia: string;
  readonly documento: string;
  readonly email: string | null;
  readonly telefone: string | null;
  readonly cep: string | null;
  readonly cidade: string | null;
  readonly uf: string | null;
  readonly fuso: string;
  readonly status: string;
  readonly versao: number;
}

/** A linha gravada, lida pelo sistema (fora do RLS), para conferir o banco e não só a resposta. */
export async function linhaDa(organizacaoId: string): Promise<LinhaDaOrganizacao> {
  return banco.comSistema(async (tx) =>
    tx.organizacao.findUniqueOrThrow({
      where: { id: organizacaoId },
      select: {
        razaoSocial: true,
        nomeFantasia: true,
        documento: true,
        email: true,
        telefone: true,
        cep: true,
        cidade: true,
        uf: true,
        fuso: true,
        status: true,
        versao: true,
      },
    }),
  );
}
