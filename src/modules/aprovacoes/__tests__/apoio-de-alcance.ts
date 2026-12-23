import type { Response } from 'supertest';
import { expect } from 'vitest';
import {
  comoDonoEmTransacao,
  dono,
  inserirAnalitica,
  inserirCategoria,
  inserirCentro,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { lancarOk } from '../../titulos/__tests__/apoio-de-alcada.js';
import { recusaDe } from '../../titulos/__tests__/apoio-de-edicao.js';
import { rejeitada } from '../../titulos/__tests__/apoio-de-reenvio.js';
import type { Titulo } from '../../titulos/__tests__/cenario-de-titulos.js';
import type { Destino } from '../repositories/titulos-no-destino.repository.js';
import { historicoDe } from './apoio-da-central.js';
import { destinoDe, eventosPara, recebidasPor, type Recebida } from './apoio-de-avisos.js';
import { type Aprovadora, type Mesa, mesa, novaPessoa, type Pessoa } from './apoio-de-decisoes.js';
import { enviar, mudarRegra, novaEva } from './apoio-de-lote.js';

/**
 * Apoio da P-49 (RN-09): marketing → anuncios → folha, e vendas à parte, numa das duas árvores. A regra da
 * mesa (a partir de R$ 5.000,00) cobre só marketing. Caio e Eva administram; Fábio é do financeiro.
 */

export const ALCANCE = 'regra_aprovacao.alcance_reduzido';
export const PRESO = '422 titulo_em_aprovacao_no_destino';

export interface MesaDaArvore extends Mesa {
  readonly destino: Destino;
  readonly marketing: string;
  readonly anuncios: string;
  readonly folha: string;
  readonly vendas: string;
  readonly eva: Aprovadora;
  readonly fabio: Aprovadora;
}

const ROTAS = { categoria: '/categorias', centro_custo: '/centros-custo' } as const;
const TABELAS = { categoria: 'categorias', centro_custo: 'centros_custo' } as const;

const no = async (destino: Destino, organizacaoId: string, paiId: string | null = null): Promise<string> =>
  destino === 'categoria'
    ? inserirCategoria({ organizacaoId, paiId })
    : inserirCentro({ organizacaoId, paiId });

const folhaDe = async (destino: Destino, organizacaoId: string, paiId: string): Promise<string> =>
  destino === 'categoria' ? inserirAnalitica({ organizacaoId, paiId }) : no(destino, organizacaoId, paiId);

/** O que a regra passa a citar na árvore em teste, pela rota, por Caio. */
export async function regraCita(m: MesaDaArvore, ids: readonly string[], versao: number): Promise<void> {
  const campo = m.destino === 'categoria' ? 'categoriaIds' : 'centroDeCustoIds';
  const resposta = await mudarRegra(m, { [campo]: ids }, versao);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
}

/** A regra termina na versão 2. */
export async function mesaDaArvore(destino: Destino): Promise<MesaDaArvore> {
  const m = await mesa();
  const { empresa } = m.ref;
  const [marketing, vendas] = [await no(destino, empresa), await no(destino, empresa)];
  const anuncios = await no(destino, empresa, marketing);
  const folha = await folhaDe(destino, empresa, anuncios);
  const fabio = await novaPessoa(m, { papel: 'financeiro', extras: [] });
  const completa = { ...m, destino, marketing, vendas, anuncios, folha, fabio, eva: await novaEva(m) };
  await regraCita(completa, [marketing], 1);
  return completa;
}

/** Rateio de 100% no nó da árvore em teste. */
const rateioEm = (m: MesaDaArvore, id: string): object => ({
  modo: 'percentual',
  linhas: [
    m.destino === 'categoria'
      ? { categoriaId: id, percentual: '100' }
      : { categoriaId: m.ref.categorias[0], centroDeCustoId: id, percentual: '100' },
  ],
});

/** Corpo que põe o título todo na folha. */
export const todoNaFolha = (m: MesaDaArvore): object => ({ rateio: rateioEm(m, m.folha) });

/** Título de Caio todo na folha; de R$ 5.000,00 para cima, cai na regra. */
export const naFolha = async (m: MesaDaArvore, valor: string, extra: object = {}): Promise<Titulo> =>
  lancarOk(m, valor, { ...todoNaFolha(m), ...extra });

export async function pendenteNaFolha(m: MesaDaArvore, valor = '9000.00'): Promise<Titulo> {
  const t = await naFolha(m, valor);
  expect(t.status).toBe('aguardando_aprovacao');
  return t;
}

export async function rejeitadoNaFolha(m: MesaDaArvore, valor?: string): Promise<Titulo> {
  const t = await pendenteNaFolha(m, valor);
  const [s] = await historicoDe(m, m.caio, t.id);
  return rejeitada(m, { t, id: s?.id ?? '' });
}

/** Aguardando sem solicitação, como um título anterior à S5.4: só sem os gatilhos se chega aqui. */
export async function semSolicitacao(t: Titulo): Promise<void> {
  await comoDonoEmTransacao(async (c) => {
    await c.query('set local session_replication_role = replica');
    await c.query('delete from solicitacoes_aprovacao where titulo_id = $1', [t.id]);
  });
}

export interface Mudanca {
  readonly por: Pessoa;
  /** Padrão: anuncios para vendas, na versão 1. */
  readonly id?: string;
  readonly paiId?: string | null;
  readonly versao?: number;
  readonly chave?: string;
}

export async function mover(m: MesaDaArvore, p: Mudanca): Promise<Response> {
  const { por, id = m.anuncios, paiId = m.vendas, versao = 1, chave } = p;
  const envio = { por, corpo: { versao, paiId }, ...(chave === undefined ? {} : { chave }) };
  return enviar(m, `${ROTAS[m.destino]}/${id}/mover`, envio);
}

export const eventosDeAlcance = async (m: Mesa): Promise<EventoDoOutbox[]> =>
  eventosPara(m.ref.empresa, [ALCANCE]);

/** O nó como gravado, as auditorias dele e os eventos de alcance da empresa. */
export async function retratoDoNo(m: MesaDaArvore, id = m.anuncios): Promise<unknown> {
  const { rows } = await dono.query(
    `select to_jsonb(n) as no,
            (select count(*)::int from auditoria_logs a where a.entidade_id = n.id) as auditorias
       from ${TABELAS[m.destino]} n where n.id = $1`,
    [id],
  );
  return [rows, await eventosDeAlcance(m)];
}

/** Recusa em "status código", com o nó, a auditoria e o outbox iguais. */
export async function recusaAoMover(m: MesaDaArvore, p: Mudanca): Promise<string> {
  const antes = await retratoDoNo(m, p.id);
  const { status, codigo } = recusaDe(await mover(m, p));
  expect(await retratoDoNo(m, p.id)).toEqual(antes);
  return `${String(status)} ${codigo}`;
}

/** 200 com o pai novo, a versão seguinte e uma auditoria por mudança; devolve quantos avisos saíram. */
export async function moverOk(m: MesaDaArvore, p: Mudanca): Promise<number> {
  const { id = m.anuncios, paiId = m.vendas, versao = 1 } = p;
  const antes = (await eventosDeAlcance(m)).length;
  const resposta = await mover(m, p);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  const { rows } = await dono.query(
    `select n.pai_id as "paiId", n.versao,
            (select array_agg(a.acao) from auditoria_logs a where a.entidade_id = n.id) as acoes
       from ${TABELAS[m.destino]} n where n.id = $1`,
    [id],
  );
  const acoes = Array.from({ length: versao }, () => `${m.destino}.mover`);
  expect(rows).toEqual([{ paiId, versao: versao + 1, acoes }]);
  return (await eventosDeAlcance(m)).length - antes;
}

export async function entregarAlcance(m: Mesa): Promise<void> {
  for (const evento of await eventosDeAlcance(m)) await destinoDe(ALCANCE).entregar(evento);
}

/** Os avisos de alcance que estas pessoas receberam. */
export async function avisosDeAlcance(...pessoas: readonly Pessoa[]): Promise<Recebida[]> {
  const recebidas = await recebidasPor(pessoas.map((p) => p.usuarioId));
  return recebidas.filter((r) => r.tipo === 'alcance_da_regra_reduzido');
}

export const quemRecebeu = (avisos: readonly Recebida[]): string[] => avisos.map((a) => a.usuarioId).sort();
export const idsDe = (...pessoas: readonly Pessoa[]): string[] => pessoas.map((p) => p.usuarioId).sort();
