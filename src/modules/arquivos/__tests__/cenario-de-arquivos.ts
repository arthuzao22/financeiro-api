import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { z } from 'zod';
import { App } from '../../../app.js';
import { montarArquivos, montarServicoDeArquivos } from '../../../composicao/arquivos.js';
import { Env } from '../../../config/env.js';
import { montarContainer, type Container } from '../../../container.js';
import { ArmazenamentoEmMemoria } from '../../../infra/armazenamento/__tests__/armazenamento-em-memoria.js';
import type { OpcoesVinculo, SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import {
  banco,
  criarEmpresa,
  criarUsuario,
  entrar,
  SEGREDO_COOKIE,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { ArquivoSchema, EnvioSchema, UrlTemporariaSchema } from '../openapi/arquivos.respostas.js';

/**
 * Cenários da S2.7 (/arquivos) no Postgres real, com o armazenamento em memória no lugar do Vercel
 * Blob (sem rede). Cada teste cria a própria empresa e o próprio usuário.
 */

export const ROTA = '/api/v1/arquivos';
const POR_MINUTO = '10000';

export const EnvioResposta = z.object({ dados: EnvioSchema.strict() }).strict();
export const ArquivoResposta = z.object({ dados: ArquivoSchema.strict() }).strict();
export const UrlResposta = z.object({ dados: UrlTemporariaSchema.strict() }).strict();

const containers: Container[] = [];

/** App pela composição real, com o `/arquivos` montado sobre o armazenamento dado. */
export function appCom(armazenamento: ArmazenamentoEmMemoria): Express {
  const env = Env.carregar({
    NODE_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    LOG_LEVEL: 'silent',
    COOKIE_SEGREDO: SEGREDO_COOKIE,
    LIMITE_REQUISICOES_POR_MINUTO: POR_MINUTO,
  });
  const base = montarContainer(env);
  containers.push(base);
  const arquivos = montarArquivos(montarServicoDeArquivos(base, armazenamento));
  return new App({ ...base, controllers: { ...base.controllers, arquivos } }).montar();
}

export async function encerrarApps(): Promise<void> {
  await Promise.all(containers.splice(0).map(async (container) => container.banco.encerrar()));
}

export interface Cenario {
  readonly empresa: string;
  readonly usuarioId: string;
  readonly sessao: SessaoWeb;
}

/** Empresa nova + usuário com o vínculo pedido + login. */
export async function cenario(app: Express, opcoes: OpcoesVinculo = {}): Promise<Cenario> {
  const empresa = await criarEmpresa({ nome: 'Loja Arquivos' });
  const usuario = await criarUsuario();
  await vincular(empresa, usuario.id, opcoes);
  return { empresa, usuarioId: usuario.id, sessao: await entrar(app, usuario.email) };
}

export async function pedirEnvio(app: Express, sessao: SessaoWeb, corpo: object): Promise<Response> {
  return request(app)
    .post(`${ROTA}/envios`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .send(corpo);
}

export interface PedidoDeConfirmacao {
  readonly sessao: SessaoWeb;
  readonly id: string;
  readonly chave?: string;
}

export async function confirmar(app: Express, pedido: PedidoDeConfirmacao): Promise<Response> {
  return request(app)
    .post(`${ROTA}/${pedido.id}/confirmar`)
    .set('Cookie', `sid=${pedido.sessao.sid}`)
    .set('X-CSRF-Token', pedido.sessao.csrf)
    .set('Idempotency-Key', pedido.chave ?? novaChave('arq'))
    .send();
}

export async function lerUrl(app: Express, sessao: SessaoWeb, id: string): Promise<Response> {
  return request(app)
    .get(`${ROTA}/${id}/url`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf);
}

export interface LinhaDoArquivo {
  readonly organizacaoId: string;
  readonly chaveStorage: string;
  readonly enviadoPor: string | null;
  readonly confirmadoEm: Date | null;
  readonly tamanhoBytes: bigint;
}

/** A linha gravada, lida pelo sistema (fora do RLS). */
export async function linhaDo(id: string): Promise<LinhaDoArquivo | null> {
  return banco.comSistema(async (tx) =>
    tx.arquivo.findUnique({
      where: { id },
      select: {
        organizacaoId: true,
        chaveStorage: true,
        enviadoPor: true,
        confirmadoEm: true,
        tamanhoBytes: true,
      },
    }),
  );
}

/** Arquivo gravado direto (como a plataforma ou o sistema faria) em outra empresa. */
export async function arquivoGravado(dados: {
  id: string;
  organizacaoId: string;
  categoria: string;
  confirmado: boolean;
}): Promise<void> {
  const { id, organizacaoId, categoria } = dados;
  const chaveStorage = `org/${organizacaoId}/${categoria}/2026/12/${id}.pdf`;
  await banco.comSistema(async (tx) =>
    tx.arquivo.create({
      data: {
        id,
        organizacaoId,
        chaveStorage,
        categoria,
        mime: 'application/pdf',
        tamanhoBytes: BigInt(1),
        confirmadoEm: dados.confirmado ? new Date() : null,
      },
    }),
  );
}
