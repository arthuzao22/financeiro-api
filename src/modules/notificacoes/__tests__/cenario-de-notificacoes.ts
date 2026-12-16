import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { z } from 'zod';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { banco, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { ContagemSchema, MarcadasSchema, NotificacaoSchema } from '../openapi/notificacoes.respostas.js';

/** Cenários da S2.8 (/notificacoes) no Postgres real. Cada teste cria a própria empresa e usuário. */

export const ROTA = '/api/v1/notificacoes';

export const ListaResposta = z
  .object({
    dados: z.array(NotificacaoSchema.strict()),
    meta: z.object({ proximoCursor: z.string().nullable() }).strict(),
  })
  .strict();
export const NotificacaoResposta = z.object({ dados: NotificacaoSchema.strict() }).strict();
export const ContagemResposta = z.object({ dados: ContagemSchema.strict() }).strict();
export const MarcadasResposta = z.object({ dados: MarcadasSchema.strict() }).strict();

export interface NotificacaoDeTeste {
  readonly usuarioId: string;
  readonly organizacaoId?: string | null;
  /** Instante de criação (para ordenar); padrão: agora. */
  readonly criadaEm?: Date;
  readonly lidaEm?: Date | null;
  readonly titulo?: string;
}

/** Grava pelo sistema (como o worker) e devolve o id. */
export async function gravarNotificacao(notificacao: NotificacaoDeTeste): Promise<string> {
  const id = novoUuidV7();
  await banco.comSistema(async (tx) =>
    tx.notificacao.createMany({
      data: [
        {
          id,
          usuarioId: notificacao.usuarioId,
          organizacaoId: notificacao.organizacaoId ?? null,
          tipo: 'teste',
          titulo: notificacao.titulo ?? 'Aviso de teste',
          corpo: 'Corpo',
          dados: { origem: 'teste' },
          lidaEm: notificacao.lidaEm ?? null,
          createdAt: notificacao.criadaEm ?? new Date(),
        },
      ],
    }),
  );
  return id;
}

/** `lida_em` gravado, lido pelo sistema (fora do RLS). */
export async function lidaEmDe(id: string): Promise<Date | null> {
  const linha = await banco.comSistema(async (tx) =>
    tx.notificacao.findUnique({ where: { id }, select: { lidaEm: true } }),
  );
  if (linha === null) throw new Error(`notificação ${id} não existe`);
  return linha.lidaEm;
}

export async function listar(app: Express, sessao: SessaoWeb, consulta = ''): Promise<Response> {
  return request(app).get(`${ROTA}${consulta}`).set('Cookie', `sid=${sessao.sid}`);
}

export async function contar(app: Express, sessao: SessaoWeb): Promise<Response> {
  return request(app).get(`${ROTA}/contagem`).set('Cookie', `sid=${sessao.sid}`);
}

export interface PedidoDeMarcacao {
  readonly sessao: SessaoWeb;
  readonly chave?: string | null;
}

function escrita(app: Express, caminho: string, pedido: PedidoDeMarcacao): request.Test {
  const req = request(app)
    .post(`${ROTA}${caminho}`)
    .set('Cookie', `sid=${pedido.sessao.sid}`)
    .set('X-CSRF-Token', pedido.sessao.csrf);
  if (pedido.chave === null) return req;
  return req.set('Idempotency-Key', pedido.chave ?? novaChave('notif'));
}

export async function marcarLida(app: Express, id: string, pedido: PedidoDeMarcacao): Promise<Response> {
  return escrita(app, `/${id}/lida`, pedido).send();
}

export async function marcarTodas(app: Express, corpo: object, pedido: PedidoDeMarcacao): Promise<Response> {
  return escrita(app, '/lidas', pedido).send(corpo);
}
