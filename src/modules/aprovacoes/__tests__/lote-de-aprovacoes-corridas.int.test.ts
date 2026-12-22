// S5.5d (QA) · corridas do lote (RN-08, RN-18, D65 c): lotes cruzados (L17), decisão individual, edição,
// reaplicação e perda da permissão (L16), nos dois sentidos. Nunca 500, impasse nem lote pela metade.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { alterar, suspender } from '../../equipe/__tests__/cenario-de-equipe.js';
import { type Comando, emOrdem, statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { recusaDe } from '../../titulos/__tests__/apoio-de-edicao.js';
import {
  aprovar,
  aprovarNa,
  type EmDecisao,
  type Mesa,
  mesa,
  mudarVencimento,
  ok,
  pendente,
  rejeitar,
} from './apoio-de-decisoes.js';
import {
  type Item,
  lote,
  loteOk,
  novaEva,
  reaplicar,
  recusadosDe,
  resumoDo,
  variosPendentes,
} from './apoio-de-lote.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Quem mexe em qualquer um destes títulos para aqui. */
const NOS_TITULOS = (...pendentes: readonly EmDecisao[]): Comando => [
  'select 1 from titulos where id = any($1::uuid[]) order by id for update',
  [pendentes.map((p) => p.t.id)],
];
const NA_AUDITORIA: Comando = ['lock table auditoria_logs in share mode'];

const velha = ({ id }: EmDecisao, versao = 2): object => ({ id, codigo: 'estado_alterado', versao });
const INTACTO = ['aguardando_aprovacao', 'pendente 1 0'];

async function dois(m: Mesa): Promise<readonly [EmDecisao, EmDecisao]> {
  return [await pendente(m), await pendente(m, '9000.01')];
}

describe('Lotes cruzados (L17)', () => {
  it('[T1, T2] de Ana na frente de [T2, T1] de Bia: um grava, o outro é recusado nos dois', async () => {
    const m = await mesa([[['ana', 'bia'], 2]]);
    const [a, b] = await dois(m);

    const [daAna, daBia] = await emOrdem(
      NOS_TITULOS(a, b),
      async () => lote(m, m.ana, [a], [b]),
      async () => lote(m, m.bia, [b], [a]),
    );

    statusDe(daAna, 200);
    expect(recusadosDe(daBia)).toEqual([velha(b), velha(a)]);
    for (const { t } of [a, b]) expect(await resumoDo(t.id)).toEqual([INTACTO[0], 'pendente 1 1']);
    await loteOk(m, m.bia, [b, 2], [a, 2]);
  });

  it('dez rodadas soltas de cinco títulos em ordens opostas: sempre um 200 e um 422 com os cinco', async () => {
    const m = await mesa([[['ana', 'bia'], 2]]);
    for (let rodada = 0; rodada < 10; rodada += 1) {
      const c = { ...m, app: novaApp() };
      const itens = (await variosPendentes(c, 5, 9000 + rodada)).map((p): Item => [p]);

      const respostas = await Promise.all([lote(c, m.ana, ...itens), lote(c, m.bia, ...itens.toReversed())]);

      expect(respostas.map((r) => r.status).sort()).toEqual([200, 422]);
      const perdeu = respostas.find((r) => r.status === 422);
      if (perdeu === undefined) throw new Error('nenhum lote foi recusado');
      expect(recusadosDe(perdeu)).toHaveLength(5);
      const { rows } = await dono.query(
        `select solicitacao_id from aprovacao_decisoes where solicitacao_id = any($1::uuid[])`,
        [itens.map(([p]) => p.id)],
      );
      expect(rows).toHaveLength(5);
    }
  }, 120_000);

  it('lotes que só dividem um título: o segundo não grava nem o que era só dele', async () => {
    const m = await mesa();
    const [a, comum, c] = [...(await dois(m)), await pendente(m, '9000.02')];

    const [primeiro, segundo] = await emOrdem(
      NOS_TITULOS(comum),
      async () => lote(m, m.ana, [comum], [a]),
      async () => lote(m, m.bia, [c], [comum]),
    );

    statusDe(primeiro, 200);
    expect(recusadosDe(segundo)).toEqual([velha(comum)]);
    expect(await resumoDo(c.t.id)).toEqual(INTACTO);
  });
});

/** O que outra pessoa faz com o primeiro título do lote. */
const OUTRAS: readonly (readonly [string, (m: Mesa, p: EmDecisao) => Promise<Response>])[] = [
  ['aprovar um deles', async (m, p) => aprovar(m, p.id, m.bia)],
  ['rejeitar um deles', async (m, p) => rejeitar(m, p.id, m.bia)],
  ['editar um deles', async (m, p) => mudarVencimento(m, { t: p.t, por: m.caio })],
  ['reaplicar a regra num deles', async (m, p) => reaplicar(m, p, { por: await novaEvaDe(m) })],
];

const evas = new Map<string, Awaited<ReturnType<typeof novaEva>>>();

/** A Eva de cada empresa, criada antes da corrida. */
async function novaEvaDe(m: Mesa): Promise<Awaited<ReturnType<typeof novaEva>>> {
  const eva = evas.get(m.ref.empresa) ?? (await novaEva(m));
  evas.set(m.ref.empresa, eva);
  return eva;
}

describe('Lote × outra ação num dos títulos', () => {
  it.each(OUTRAS)(
    '%s antes → o lote inteiro é recusado e o outro título fica como estava',
    async (_n, agir) => {
      const m = await mesa();
      const [a, b] = await dois(m);
      await novaEvaDe(m);

      const [outra, doLote] = await emOrdem(
        NOS_TITULOS(a),
        async () => agir(m, a),
        async () => lote(m, m.ana, [b], [a]),
      );

      statusDe(outra, 200);
      expect(recusadosDe(doLote)).toEqual([velha(a)]);
      expect(await resumoDo(b.t.id)).toEqual(INTACTO);
    },
  );

  it.each(OUTRAS)('o lote antes de %s → os dois aprovados; a outra ação leva 409', async (_nome, agir) => {
    const m = await mesa();
    const [a, b] = await dois(m);
    await novaEvaDe(m);

    const [doLote, outra] = await emOrdem(
      NOS_TITULOS(a),
      async () => lote(m, m.ana, [b], [a]),
      async () => agir(m, a),
    );

    statusDe(doLote, 200);
    expect(recusaDe(outra).status).toBe(409);
    for (const { t } of [a, b]) expect(await resumoDo(t.id)).toEqual(['aberto', 'aprovada 1 1']);
  });
});

describe('Lote × perda da permissão (L16)', () => {
  it.each<readonly [string, (m: Mesa) => Promise<Response>]>([
    [
      'suspender Ana',
      async (m) => suspender(m.app, m.ana.vinculoId, { sessao: m.caio.sessao, corpo: { versao: 1 } }),
    ],
    [
      'negar titulos.aprovar a Ana',
      async (m) => {
        const corpo = { versao: 1, permissoesNegadas: ['titulos.aprovar'] };
        return alterar(m.app, m.ana.vinculoId, { sessao: m.caio.sessao, corpo });
      },
    ],
  ])('%s antes → um 403 só para o lote, mesmo com item recusável; nada gravado', async (_nome, mudar) => {
    const m = await mesa();
    const [a, b] = await dois(m);

    const [mudanca, doLote] = await emOrdem(
      NA_AUDITORIA,
      async () => mudar(m),
      async () => lote(m, m.ana, [a], [b, 9]),
    );

    statusDe(mudanca, 200);
    const detalhes = { permissao: 'titulos.aprovar' };
    expect(recusaDe(doLote)).toEqual({ status: 403, codigo: 'sem_permissao', detalhes });
    for (const { t } of [a, b]) expect(await resumoDo(t.id)).toEqual(INTACTO);
    await loteOk(m, m.bia, [a], [b]);
  });
});

/** Tudo solto sobre os mesmos quatro títulos. */
const ataques = (m: Mesa, eva: Mesa['ana'], ps: readonly EmDecisao[]): Promise<Response>[] => [
  lote(m, m.ana, ...ps.map((p): Item => [p])),
  lote(m, m.bia, ...ps.toReversed().map((p): Item => [p])),
  ...ps.slice(0, 2).map(async (p) => aprovar(m, p.id, m.davi)),
  ...ps.slice(1, 3).map(async (p) => mudarVencimento(m, { t: p.t, por: m.caio })),
  ...ps.slice(2).map(async (p) => reaplicar(m, p, { por: eva })),
];

describe('Tudo ao mesmo tempo', () => {
  it('lotes, decisões, edições e reaplicações soltas → sem 500; título e solicitação coerentes', async () => {
    const m = await mesa();
    const eva = await novaEva(m);
    const ps = await variosPendentes(m, 4);

    const respostas = await Promise.all(ataques(m, eva, ps));

    expect(respostas.map((r) => r.status).filter((s) => ![200, 409, 422].includes(s))).toEqual([]);
    const { rows } = await dono.query(
      `select t.id from titulos t
         join lateral (select s.status, s.id from solicitacoes_aprovacao s where s.titulo_id = t.id
                        order by s.numero desc limit 1) u on true
        where t.organizacao_id = $1
          and not (t.status = 'aberto' and t.aprovado_em is not null and u.status = 'aprovada'
                   and (select count(*) from aprovacao_decisoes d where d.solicitacao_id = u.id) = 1
                or t.status = 'aguardando_aprovacao' and t.aprovado_em is null and u.status = 'pendente'
                   and not exists (select 1 from aprovacao_decisoes d where d.solicitacao_id = u.id))`,
      [m.ref.empresa],
    );
    expect(rows).toEqual([]);
  });

  it('dois lotes completam o nível de dois mínimos, um depois do outro', async () => {
    const m = await mesa([[['ana', 'bia'], 2]]);
    const [a, b] = await dois(m);
    await loteOk(m, m.ana, [a], [b]);
    await ok(aprovarNa(m, 2, { id: a.id, por: m.bia }));
    await loteOk(m, m.bia, [b, 2]);
    for (const { t } of [a, b]) expect(await resumoDo(t.id)).toEqual(['aberto', 'aprovada 1 2']);
  });
});
