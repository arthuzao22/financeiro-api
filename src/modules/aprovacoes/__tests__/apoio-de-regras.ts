import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import { inserirRegra, type NivelDoRetrato } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { comoApp, comoDonoEmTransacao, dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { assinar, erroDe, novaApp, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { cenario, criarMembro, type OpcoesDoMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { cenaDoCancelamento } from '../../titulos/__tests__/apoio-de-cancelamento.js';
import type { CenaComTitulo } from '../../titulos/__tests__/apoio-de-edicao.js';
import { RegraDeAprovacaoSchema } from '../openapi/regras-de-aprovacao.respostas.js';

/**
 * Apoio de /aprovacoes/regras (S5.3) no Postgres real. Cada teste cria a própria empresa, com plano
 * que tem o módulo `aprovacoes`, e um admin logado (o limite é de 30 escritas por minuto por usuário).
 * `recusada` prova em toda recusa que as regras, os níveis, a auditoria e os eventos da empresa não mudaram.
 */

export const ROTA = '/api/v1/aprovacoes/regras';
/** Id bem formado que não existe. */
export const FANTASMA = '019b0000-0000-7000-8000-0000000000ff';

const RegraResposta = z.object({ dados: RegraDeAprovacaoSchema.strict() }).strict();
const RegrasResposta = z.object({ dados: z.array(RegraDeAprovacaoSchema.strict()) }).strict();
export type Regra = z.infer<typeof RegraDeAprovacaoSchema>;

export interface Cena {
  readonly app: Express;
  readonly empresa: string;
  readonly usuarioId: string;
  readonly sessao: SessaoWeb;
}

export async function cenaDeRegras(): Promise<Cena> {
  const app = novaApp();
  const { empresa, ator, sessao } = await cenario(app);
  await assinar({ organizacaoId: empresa }, { modulos: ['aprovacoes'] });
  return { app, empresa, usuarioId: ator.usuarioId, sessao };
}

export interface CenaDeRegrasComTitulo {
  readonly cena: Cena;
  readonly tituloId: string;
  /** A mesma cena, para as rotas de /titulos. */
  readonly doTitulo: CenaComTitulo;
}

/** Título a pagar de R$ 1.000,00, aberto, numa empresa com o módulo. */
export async function cenaDeRegrasComTitulo(): Promise<CenaDeRegrasComTitulo> {
  const doTitulo = await cenaDoCancelamento();
  const { empresa, usuarioId, sessao } = doTitulo.ref;
  await assinar({ organizacaoId: empresa }, { modulos: ['aprovacoes'] });
  return { cena: { app: doTitulo.app, empresa, usuarioId, sessao }, tituloId: doTitulo.t.id, doTitulo };
}

/** Pessoa com vínculo na empresa da cena (padrão: aprovador ativo); devolve o id do usuário. */
export async function pessoa(cena: Cena, opcoes: OpcoesDoMembro = {}): Promise<string> {
  return (await criarMembro(cena.empresa, { papel: 'aprovador', ...opcoes })).usuarioId;
}

/** Aprovadores ativos num comando só (sem hash de senha: não entram); devolve os ids. */
export async function encherDeAprovadores(cena: Cena, quantos: number): Promise<string[]> {
  return comoApp({ sistema: true }, async (c) => {
    const { rows } = await c.query<{ id: string }>(
      `insert into usuarios (id, nome, email, senha_hash)
       select id, 'Usuário Teste', id || '@teste.local', 'hash'
         from (select gen_random_uuid() as id from generate_series(1, $1::int)) as novos returning id`,
      [quantos],
    );
    const ids = rows.map((linha) => linha.id);
    await c.query(
      `insert into organizacao_usuarios (id, organizacao_id, usuario_id, papel, status)
       select gen_random_uuid(), $1, u, 'aprovador', 'ativo' from unnest($2::uuid[]) as u`,
      [cena.empresa, ids],
    );
    return ids;
  });
}

/** Níveis como vão no corpo. */
export const dePapel = (papel: string, aprovacoesMinimas = 1): object => ({ aprovacoesMinimas, papel });
export const dePessoas = (usuarioIds: readonly string[], aprovacoesMinimas = 1): object => ({
  aprovacoesMinimas,
  usuarioIds,
});

/** O mesmo nível como fica na auditoria (a ordem é a posição, 1..n). */
export const nivelGravado = (ordem: number, nivel: object): object => ({
  ordem,
  usuarioIds: [],
  papel: null,
  ...nivel,
});

/** Corpo mínimo: um nível do papel administrador, que a cena sempre cumpre (sem aviso). */
export const corpoDaRegra = (extra: object = {}): object => ({
  nome: 'Alçada',
  niveis: [dePapel('admin_empresa')],
  ...extra,
});

export interface Pedido {
  readonly corpo: object;
  readonly chave?: string;
  readonly sessao?: SessaoWeb;
}

export interface PedidoDeAlteracao extends Pedido {
  readonly id: string;
}

function comSessao(teste: request.Test, sessao: SessaoWeb): request.Test {
  return teste.set('Cookie', `sid=${sessao.sid}`).set('X-CSRF-Token', sessao.csrf);
}

export async function postar(cena: Cena, pedido: Pedido): Promise<Response> {
  return comSessao(request(cena.app).post(ROTA), pedido.sessao ?? cena.sessao)
    .set('Idempotency-Key', pedido.chave ?? novaChave('regras'))
    .send(pedido.corpo);
}

export async function alterar(cena: Cena, pedido: PedidoDeAlteracao): Promise<Response> {
  return comSessao(request(cena.app).patch(`${ROTA}/${pedido.id}`), pedido.sessao ?? cena.sessao)
    .set('Idempotency-Key', pedido.chave ?? novaChave('regras'))
    .send(pedido.corpo);
}

/** GET de `caminho` (ex.: `/<id>` ou `?ativo=true`). */
export async function ler(cena: Cena, caminho = '', sessao: SessaoWeb = cena.sessao): Promise<Response> {
  return comSessao(request(cena.app).get(`${ROTA}${caminho}`), sessao);
}

function comStatus(resposta: Response, status: number): Response {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(status);
  return resposta;
}

export const regraDe = (resposta: Response): Regra => RegraResposta.parse(resposta.body).dados;

export async function obter(cena: Cena, id: string): Promise<Regra> {
  return regraDe(comStatus(await ler(cena, `/${id}`), 200));
}

export async function listar(cena: Cena, consulta = ''): Promise<Regra[]> {
  return RegrasResposta.parse(comStatus(await ler(cena, consulta), 200).body).dados;
}

/** Criação aceita: 201 e GET igual à resposta. */
export async function criarOk(cena: Cena, extra: object = {}): Promise<Regra> {
  const regra = regraDe(comStatus(await postar(cena, { corpo: corpoDaRegra(extra) }), 201));
  expect(await obter(cena, regra.id)).toEqual(regra);
  return regra;
}

/** Alteração aceita que mudou algo: 200, versão +1 e GET igual à resposta. */
export async function alterarOk(cena: Cena, regra: Regra, mudancas: object): Promise<Regra> {
  const pedido = { id: regra.id, corpo: { versao: regra.versao, ...mudancas } };
  const depois = regraDe(comStatus(await alterar(cena, pedido), 200));
  expect(depois.versao).toBe(regra.versao + 1);
  expect(await obter(cena, regra.id)).toEqual(depois);
  return depois;
}

export interface LoteDeRegras {
  readonly quantas: number;
  readonly niveis: readonly NivelDoRetrato[];
  readonly ativo?: boolean;
}

/** Regras gravadas direto no banco, num COMMIT só (a rota aceita 30 por minuto). */
export async function encherDeRegras(cena: Cena, lote: LoteDeRegras): Promise<void> {
  const { quantas, niveis, ativo = true } = lote;
  const regra = { organizacaoId: cena.empresa, niveis, ativo };
  await comoDonoEmTransacao(async (c) => {
    for (let i = 0; i < quantas; i += 1) await inserirRegra(regra, c);
  });
}

/** Regras, níveis (com os ids das linhas), auditoria e eventos (S5.6b) da empresa, como gravados. */
export async function gravadoNa(empresa: string): Promise<unknown> {
  const { rows } = await dono.query<{ gravado: unknown }>(
    `select jsonb_build_object(
       'regras', (select jsonb_agg(to_jsonb(r) order by r.id) from regras_aprovacao r
                   where r.organizacao_id = $1),
       'niveis', (select jsonb_agg(to_jsonb(n) order by n.id) from regra_niveis n
                   where n.organizacao_id = $1),
       'auditorias', (select count(*) from auditoria_logs a
                       where a.organizacao_id = $1 and a.entidade_tipo = 'regra_aprovacao'),
       'eventos', (select count(*) from eventos_outbox e
                    where e.organizacao_id = $1 and e.tipo = 'regra_aprovacao.mudou')) as gravado`,
    [empresa],
  );
  return rows[0]?.gravado;
}

export interface Recusa {
  readonly status: number;
  readonly codigo: string;
  readonly detalhes: Record<string, unknown>;
}

export const recusaDe = (resposta: Response): Recusa => {
  const { codigo, detalhes } = erroDe(resposta);
  return { status: resposta.status, codigo, detalhes };
};

/** Pedido recusado: devolve o erro e prova que nada da empresa mudou. */
export async function recusada(cena: Cena, pedir: () => Promise<Response>): Promise<Recusa> {
  const antes = await gravadoNa(cena.empresa);
  const resposta = await pedir();
  expect(resposta.status, JSON.stringify(resposta.body)).toBeGreaterThanOrEqual(400);
  expect(await gravadoNa(cena.empresa)).toEqual(antes);
  return recusaDe(resposta);
}

export interface AuditoriaDaRegra {
  readonly acao: string;
  readonly organizacao_id: string;
  readonly usuario_id: string;
  readonly antes: Record<string, unknown> | null;
  readonly depois: Record<string, unknown>;
}

export async function auditoriasDa(regraId: string): Promise<AuditoriaDaRegra[]> {
  const { rows } = await dono.query<AuditoriaDaRegra>(
    `select acao, organizacao_id, usuario_id, antes, depois from auditoria_logs
      where entidade_tipo = 'regra_aprovacao' and entidade_id = $1 order by created_at, id`,
    [regraId],
  );
  return rows;
}
