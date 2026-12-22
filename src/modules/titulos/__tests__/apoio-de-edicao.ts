import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { setTimeout as esperar } from 'node:timers/promises';
import { expect } from 'vitest';
import { dono, type Executor } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { erroDe, novaApp, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criar, type Referencias, referencias, ROTA, type Titulo, tituloDe } from './cenario-de-titulos.js';

/**
 * Apoio de PATCH /titulos/:id (S4.5, QA). `editarOk` confere em toda edição aceita o que não pode
 * quebrar: versão +1, GET igual à resposta, valor_total = Σ ativas = Σ rateio e ativas numeradas
 * 1..n pelo vencimento. `recusada` confere em toda recusa que nada foi gravado (linhas, auditoria
 * e outbox do título iguais, byte a byte).
 */

export interface Cena {
  readonly app: Express;
  readonly ref: Referencias;
}

export interface CenaComTitulo extends Cena {
  readonly t: Titulo;
}

export type Parcela = Titulo['parcelas'][number];

export interface PedidoDePatch {
  readonly id: string;
  readonly corpo: object;
  readonly chave?: string;
}

export async function editar(app: Express, sessao: SessaoWeb, pedido: PedidoDePatch): Promise<Response> {
  return request(app)
    .patch(`${ROTA}/${pedido.id}`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', pedido.chave ?? novaChave('titulos'))
    .send(pedido.corpo);
}

export async function ler(cena: Cena, caminho: string): Promise<Response> {
  const { sessao } = cena.ref;
  return request(cena.app)
    .get(`${ROTA}/${caminho}`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf);
}

/** Parcela do corpo manual: sem `id` = nova. */
export const parcela = (valor: string, vencimento: string, id?: string): object =>
  id === undefined ? { valor, vencimento } : { id, valor, vencimento };

export const manual = (...parcelas: readonly object[]): object => ({ modo: 'manual', parcelas });

export const iguais = (
  valorTotal: string,
  quantidade: number,
  primeiroVencimento = '2027-01-10',
): object => ({
  modo: 'partes_iguais',
  valorTotal,
  quantidade,
  primeiroVencimento,
  intervalo: { unidade: 'meses', quantidade: 1 },
});

/** Linhas [categoria, percentual] sem centro. */
export const percentual = (...linhas: readonly (readonly [string, string])[]): object => ({
  modo: 'percentual',
  linhas: linhas.map(([categoriaId, pct]) => ({ categoriaId, percentual: pct })),
});

export const porValor = (...linhas: readonly (readonly [string, string])[]): object => ({
  modo: 'valor',
  linhas: linhas.map(([categoriaId, valor]) => ({ categoriaId, valor })),
});

/** T1 do parecer: 33,33 · 33,33 · 33,34 em 10/01, 10/02 e 10/03/2027; 66,6667% e 33,3333%. */
export function corpoT1(ref: Referencias): Record<string, unknown> {
  const [cat1, cat2] = ref.categorias;
  return {
    tipo: 'pagar',
    pessoaId: ref.pessoaId,
    descricao: 'Título T1',
    competencia: '2027-01',
    parcelamento: iguais('100.00', 3),
    rateio: percentual([cat1, '66.6667'], [cat2, '33.3333']),
  };
}

/** Uma parcela, uma categoria a 100% (o rateio acompanha qualquer total). */
export function corpoUnico(ref: Referencias, valor: string, vencimento: string): Record<string, unknown> {
  return {
    ...corpoT1(ref),
    parcelamento: manual(parcela(valor, vencimento)),
    rateio: percentual([ref.categorias[0], '100']),
  };
}

export async function criarNa(cena: Cena, corpo: object): Promise<Titulo> {
  const resposta = await criar(cena.app, cena.ref.sessao, corpo);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  return tituloDe(resposta);
}

/** Empresa nova com o T1, mudado pelo que vier em `extra`. */
export async function cenaT1(extra: (ref: Referencias) => object = () => ({})): Promise<CenaComTitulo> {
  const app = novaApp();
  const ref = await referencias(app);
  const cena = { app, ref };
  return { ...cena, t: await criarNa(cena, { ...corpoT1(ref), ...extra(ref) }) };
}

const centavos = (valor: string): number => Number(valor.replace('.', ''));

const soma = (valores: readonly string[]): number =>
  valores.reduce((total, valor) => total + centavos(valor), 0);

export const ativas = (t: Titulo): Parcela[] => t.parcelas.filter((p) => p.status !== 'cancelada');

/** Total = Σ ativas = Σ rateio; ativas numeradas 1..n pelo vencimento. */
export function conferirInvariantes(t: Titulo): void {
  const vivas = ativas(t);
  expect(soma(vivas.map((p) => p.valor))).toBe(centavos(t.valorTotal));
  expect(soma(t.rateio.linhas.map((linha) => linha.valor))).toBe(centavos(t.valorTotal));
  const porNumero = [...vivas].sort((x, y) => x.numero - y.numero);
  expect(porNumero.map((p) => p.numero)).toEqual(porNumero.map((_, i) => i + 1));
  const vencimentos = porNumero.map((p) => p.vencimento);
  expect(vencimentos).toEqual([...vencimentos].sort());
}

/** Edição aceita que mudou algo (versão +1), na versão de `t`, com as invariantes conferidas. */
export async function editarOk(cena: CenaComTitulo, corpo: object, t: Titulo = cena.t): Promise<Titulo> {
  const pedido = { id: t.id, corpo: { versao: t.versao, ...corpo } };
  const resposta = await editar(cena.app, cena.ref.sessao, pedido);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  const depois = tituloDe(resposta);
  expect(depois.versao).toBe(t.versao + 1);
  expect(tituloDe(await ler(cena, t.id))).toEqual(depois);
  conferirInvariantes(depois);
  return depois;
}

/** Título, parcelas, rateio, auditoria e outbox do título, como gravados. */
export async function gravadoDo(id: string): Promise<unknown> {
  const { rows } = await dono.query<{ gravado: unknown }>(
    `select jsonb_build_object(
       'titulo', (select to_jsonb(t) from titulos t where t.id = $1),
       'parcelas', (select jsonb_agg(to_jsonb(p) order by p.id) from parcelas p where p.titulo_id = $1),
       'rateio', (select jsonb_agg(to_jsonb(r) order by r.id) from titulo_rateios r where r.titulo_id = $1),
       'auditorias', (select count(*) from auditoria_logs a where a.entidade_id = $1
                       or a.entidade_id in (select p.id from parcelas p where p.titulo_id = $1)),
       'eventos', (select count(*) from eventos_outbox e where e.agregado_id = $1
                    or e.agregado_id in (select p.id from parcelas p where p.titulo_id = $1))
     ) as gravado`,
    [id],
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

/** Edição recusada: devolve o erro e prova que nada do título mudou. */
export async function recusada(cena: CenaComTitulo, corpo: object, t: Titulo = cena.t): Promise<Recusa> {
  const antes = await gravadoDo(t.id);
  const pedido = { id: t.id, corpo: { versao: t.versao, ...corpo } };
  const resposta = await editar(cena.app, cena.ref.sessao, pedido);
  expect(resposta.status, JSON.stringify(resposta.body)).toBeGreaterThanOrEqual(400);
  expect(await gravadoDo(t.id)).toEqual(antes);
  return recusaDe(resposta);
}

/** Edição que não muda nada: 200 com o título atual e nada gravado. */
export async function semEfeito(cena: CenaComTitulo, corpo: object, t: Titulo = cena.t): Promise<void> {
  const antes = await gravadoDo(t.id);
  const pedido = { id: t.id, corpo: { versao: t.versao, ...corpo } };
  const resposta = await editar(cena.app, cena.ref.sessao, pedido);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  expect(tituloDe(resposta)).toEqual(t);
  expect(await gravadoDo(t.id)).toEqual(antes);
}

/** A parcela na posição da resposta (por número); erro se não houver (nunca id indefinido no corpo). */
export function parcelaEm(t: Titulo, indice: number): Parcela {
  const achada = t.parcelas[indice];
  if (achada === undefined) throw new Error(`título sem a parcela ${String(indice)}`);
  return achada;
}

/** A, B e C do T1 (ids). */
export function idsDoT1(t: Titulo): { readonly a: string; readonly b: string; readonly c: string } {
  return { a: parcelaEm(t, 0).id, b: parcelaEm(t, 1).id, c: parcelaEm(t, 2).id };
}

/** P1: A 50,00 em 10/01, B 50,00 em 10/02; C sai. */
export function corpoP1(t: Titulo): object {
  const { a, b } = idsDoT1(t);
  return { parcelamento: manual(parcela('50.00', '2027-01-10', a), parcela('50.00', '2027-02-10', b)) };
}

/** P2 (sobre o P1): A e B a 33,33 e uma nova de 33,34 em 10/03. */
export function corpoP2(t: Titulo): object {
  const { a, b } = idsDoT1(t);
  return {
    parcelamento: manual(
      parcela('33.33', '2027-01-10', a),
      parcela('33.33', '2027-02-10', b),
      parcela('33.34', '2027-03-10'),
    ),
  };
}

/** [número, valor, vencimento, status], na ordem da resposta. */
export const resumo = (t: Titulo): unknown[] =>
  t.parcelas.map((p) => [p.numero, p.valor, p.vencimento, p.status]);

export const valoresDoRateio = (t: Titulo): string[] => t.rateio.linhas.map((linha) => linha.valor);

export interface Auditoria {
  readonly acao: string;
  readonly entidade_id: string;
  readonly usuario_id: string;
  readonly antes: Record<string, unknown> | null;
  readonly depois: Record<string, unknown>;
  readonly transacao: string;
}

/** Auditoria do título e das parcelas dele, sem a criação, na ordem gravada. */
export async function auditoriasDaEdicao(id: string): Promise<Auditoria[]> {
  const { rows } = await dono.query<Auditoria>(
    `select a.acao, a.entidade_id, a.usuario_id, a.antes, a.depois, a.xmin::text as transacao
       from auditoria_logs a
      where (a.entidade_id = $1 or a.entidade_id in (select p.id from parcelas p where p.titulo_id = $1))
        and a.acao <> 'titulo.criar'
      order by a.created_at, a.id`,
    [id],
  );
  return rows;
}

export interface Evento {
  readonly tipo: string;
  readonly agregado_id: string;
  readonly payload: unknown;
}

/** Eventos do outbox das parcelas do título. */
export async function eventosDasParcelas(id: string): Promise<Evento[]> {
  const { rows } = await dono.query<Evento>(
    `select tipo, agregado_id, payload from eventos_outbox
      where agregado_id in (select p.id from parcelas p where p.titulo_id = $1) order by id`,
    [id],
  );
  return rows;
}

type TabelaDeCadastro = 'pessoas' | 'categorias' | 'centros_custo' | 'contas_financeiras';

const DESATIVAR: Readonly<Record<TabelaDeCadastro, string>> = {
  pessoas: 'update pessoas set ativo = false where id = $1',
  categorias: 'update categorias set ativo = false where id = $1',
  centros_custo: 'update centros_custo set ativo = false where id = $1',
  contas_financeiras: 'update contas_financeiras set ativo = false where id = $1',
};

/** Desativa uma referência já usada pelo título (como o cadastro faria). */
export async function desativar(tabela: TabelaDeCadastro, id: string): Promise<void> {
  const { rowCount } = await dono.query(DESATIVAR[tabela], [id]);
  expect(rowCount).toBe(1);
}

const TENTATIVAS = 200;
const INTERVALO_MS = 20;

/** Espera (por consulta, sem sleep fixo) alguém ficar parado numa trava da conexão `pid`. */
async function esperarAlguemPreso(pid: number): Promise<void> {
  for (let i = 0; i < TENTATIVAS; i += 1) {
    const { rows } = await dono.query<{ preso: boolean }>(
      `select exists (select 1 from pg_locks l
                       where not l.granted and $1::int = any(pg_blocking_pids(l.pid))) as preso`,
      [pid],
    );
    if (rows[0]?.preso === true) return;
    await esperar(INTERVALO_MS);
  }
  throw new Error('a edição não chegou a esperar a trava');
}

/**
 * Outra transação (dono) grava e segura as travas; o PATCH começa e espera; a primeira faz COMMIT.
 * Devolve a resposta do PATCH.
 */
export async function editarDurante(
  outra: (conexao: Executor) => Promise<void>,
  patch: () => Promise<Response>,
): Promise<Response> {
  const conexao = await dono.connect();
  try {
    await conexao.query('begin');
    await outra(conexao);
    const { rows } = await conexao.query<{ pid: number }>('select pg_backend_pid() as pid');
    const pendente = patch();
    await esperarAlguemPreso(rows[0]?.pid ?? 0);
    await conexao.query('commit');
    return await pendente;
  } finally {
    conexao.release(true);
  }
}
