import type { Response } from 'supertest';
import { expect } from 'vitest';
import type { RegraDoCenario } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono, esperarQuemEspera } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { alterar } from '../../aprovacoes/__tests__/apoio-de-regras.js';
import type { CenaDaAlcada } from './apoio-de-alcada.js';

/** Corridas da alçada (S5.4): pausas por trava, sem sleep fixo. */

/** Uma transação do dono aberta pelo teste: segura o que `travar` pegou até o `soltar`. */
export interface Pausa {
  readonly pid: number;
  readonly soltar: (fim?: 'commit' | 'rollback') => Promise<void>;
}

export type Comando = readonly [sql: string, valores?: unknown[]];

export async function comPausa<T>(
  comandos: readonly Comando[],
  corrida: (pausa: Pausa) => Promise<T>,
): Promise<T> {
  const conexao = await dono.connect();
  try {
    await conexao.query('begin');
    for (const [sql, valores] of comandos) await conexao.query(sql, valores);
    const { rows } = await conexao.query<{ pid: number }>('select pg_backend_pid() as pid');
    return await corrida({
      pid: rows[0]?.pid ?? 0,
      soltar: async (fim = 'commit') => {
        await conexao.query(fim);
      },
    });
  } finally {
    conexao.release(true);
  }
}

/** A conexão da rota que está parada numa trava de `pid`. */
export async function quemEspera(pid: number): Promise<number> {
  await esperarQuemEspera(pid);
  const { rows } = await dono.query<{ pid: number }>(
    'select pid from pg_stat_activity where $1::int = any(pg_blocking_pids(pid)) limit 1',
    [pid],
  );
  return rows[0]?.pid ?? 0;
}

type Acao = () => Promise<Response>;

/** `primeira` para na pausa, `segunda` entra na fila atrás dela; solta a pausa e espera as duas. */
export async function emOrdem(pausa: Comando, primeira: Acao, segunda: Acao): Promise<[Response, Response]> {
  return comPausa([pausa], async ({ pid, soltar }) => {
    const naFrente = primeira();
    const pidDaPrimeira = await quemEspera(pid);
    const atras = segunda();
    await esperarQuemEspera(pidDaPrimeira);
    await soltar();
    return Promise.all([naFrente, atras]);
  });
}

export const statusDe = (resposta: Response, status: number): Response => {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(status);
  return resposta;
};

/** PATCH da regra pela rota, na versão 1, pelo administrador da cena. */
export async function patch(cena: CenaDaAlcada, regra: RegraDoCenario, mudancas: object): Promise<Response> {
  const { empresa, usuarioId, sessao } = cena.ref;
  const daRegra = { app: cena.app, empresa, usuarioId, sessao };
  return alterar(daRegra, { id: regra.id, corpo: { versao: 1, ...mudancas } });
}

/** Para quem abre ou encerra solicitação, com as regras já travadas (leituras seguem livres). */
export const NA_ABERTURA: Comando = ['lock table solicitacoes_aprovacao in share mode'];

/** A trava que a plataforma (S5.4c) toma para tirar o módulo. */
export const EXCLUSIVA: Comando = [`select pg_advisory_xact_lock(hashtext('modulo_aprovacoes'), 0)`];

/** Muda o fim da assinatura, como a plataforma (S5.4c) fará sob a trava exclusiva. */
export const vigenteAte = (cena: CenaDaAlcada, ate: string): Comando => [
  `update assinaturas_plataforma set vigente_ate = ${ate} where id = $1`,
  [cena.assinaturaId],
];
