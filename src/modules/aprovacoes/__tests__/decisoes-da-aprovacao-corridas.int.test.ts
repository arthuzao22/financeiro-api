// S5.5b · corridas de aprovar e rejeitar pela rota (RN-08, RN-09, RN-12; D61 d): outra decisão, edição,
// cancelamento e mudança no vínculo de quem decide, nos dois sentidos. Uma passa e a outra recebe 409 ou
// 403; nunca 500, impasse ou título e solicitação divergentes. As pausas são por trava, sem sleep fixo.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { alterar, suspender } from '../../equipe/__tests__/cenario-de-equipe.js';
import { cancelar, MOTIVO as MOTIVO_DO_CANCELAMENTO } from '../../titulos/__tests__/apoio-de-cancelamento.js';
import { type Comando, emOrdem, NA_ABERTURA, statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { fotografar } from '../../titulos/__tests__/apoio-de-edicao-com-alcada.js';
import { recusaDe } from '../../titulos/__tests__/apoio-de-edicao.js';
import type { Titulo } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  aprovar,
  aprovarNa,
  type Decidir,
  decisoesDa,
  type EmDecisao,
  type Mesa,
  mesa,
  mudarVencimento,
  ok,
  pendente,
  rejeitar,
} from './apoio-de-decisoes.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Toda ação sobre o título para aqui e entra na fila da linha dele. */
const NO_TITULO = (t: Titulo): Comando => ['select 1 from titulos where id = $1 for update', [t.id]];
/** Para a equipe depois de mudar o vínculo, ao auditar. */
const NA_AUDITORIA: Comando = ['lock table auditoria_logs in share mode'];
const ALTERADO = { status: 409, codigo: 'estado_alterado' };

/** Status do título e da última solicitação, e quantas decisões ela tem. */
async function situacaoDo(tituloId: string): Promise<string> {
  const { status, solicitacoes } = await fotografar(tituloId);
  const ultima = solicitacoes.at(-1);
  return `${status} ${ultima?.status ?? '-'} ${String(ultima?.decisoes ?? 0)}`;
}

const cancelarNa = async (m: Mesa, t: Titulo): Promise<Response> =>
  cancelar(m, { id: t.id, corpo: { versao: t.versao, justificativa: MOTIVO_DO_CANCELAMENTO } });

const suspenderAna = async (m: Mesa): Promise<Response> =>
  suspender(m.app, m.ana.vinculoId, { sessao: m.caio.sessao, corpo: { versao: 1 } });

const negarAAna = async (m: Mesa): Promise<Response> => {
  const corpo = { versao: 1, permissoesNegadas: ['titulos.aprovar'] };
  return alterar(m.app, m.ana.vinculoId, { sessao: m.caio.sessao, corpo });
};

describe('Duas decisões ao mesmo tempo', () => {
  it('nível de duas: uma 200 e a outra 409 com a versão nova; ao repetir, abre', async () => {
    const m = await mesa([[['ana', 'bia'], 2]]);
    const { t, id } = await pendente(m);

    const [daAna, daBia] = await emOrdem(
      NO_TITULO(t),
      async () => aprovar(m, id, m.ana),
      async () => aprovar(m, id, m.bia),
    );

    statusDe(daAna, 200);
    expect(recusaDe(daBia)).toEqual({ ...ALTERADO, detalhes: { versao: 2 } });
    expect(await situacaoDo(t.id)).toBe('aguardando_aprovacao pendente 1');
    await ok(aprovarNa(m, 2, { id, por: m.bia }));
    expect(await situacaoDo(t.id)).toBe('aberto aprovada 2');
  });

  it('a mesma dupla nos dois níveis: uma decisão no 1º, e só quem perdeu decide o 2º', async () => {
    const m = await mesa([[['ana', 'bia']], [['ana', 'bia']]]);
    const { t, id } = await pendente(m);

    const respostas = await Promise.all([aprovar(m, id, m.ana), aprovar(m, id, m.bia)]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await situacaoDo(t.id)).toBe('aguardando_aprovacao pendente 1');
    const [venceu, perdeu] = respostas[0].status === 200 ? [m.ana, m.bia] : [m.bia, m.ana];
    const deNovo = await aprovarNa(m, 2, { id, por: venceu });
    expect(recusaDe(deNovo)).toMatchObject({ status: 403, codigo: 'aprovador_ja_decidiu' });
    await ok(aprovarNa(m, 2, { id, por: perdeu }));
    expect(await situacaoDo(t.id)).toBe('aberto aprovada 2');
  });

  it('a mesma pessoa duas vezes, com chaves diferentes → uma decisão só', async () => {
    const m = await mesa([[['ana', 'bia'], 2]]);
    const { t, id } = await pendente(m);

    const respostas = await Promise.all([aprovar(m, id, m.ana), aprovar(m, id, m.ana)]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await situacaoDo(t.id)).toBe('aguardando_aprovacao pendente 1');
  });

  it.each<[string, Decidir, Decidir, string]>([
    ['aprovar antes de rejeitar → aberto', aprovar, rejeitar, 'aberto aprovada 1'],
    ['rejeitar antes de aprovar → rejeitado', rejeitar, aprovar, 'rejeitado rejeitada 1'],
  ])('%s; a outra 409', async (...caso) => {
    const [, primeira, segunda, fim] = caso;
    const m = await mesa();
    const { t, id } = await pendente(m);

    const [venceu, perdeu] = await emOrdem(
      NO_TITULO(t),
      async () => primeira(m, id, m.ana),
      async () => segunda(m, id, m.bia),
    );

    statusDe(venceu, 200);
    expect(recusaDe(perdeu)).toMatchObject(ALTERADO);
    expect(await situacaoDo(t.id)).toBe(fim);
  });
});

describe('Decidir × editar', () => {
  const porCaio = async (m: Mesa, t: Titulo): Promise<Response> => mudarVencimento(m, { t, por: m.caio });

  it.each<[string, Decidir, string]>([
    ['aprovar', aprovar, 'aberto aprovada 1'],
    ['rejeitar', rejeitar, 'rejeitado rejeitada 1'],
  ])('%s antes → a edição leva 409 e a decisão fica', async (_caso, decidir, fim) => {
    const m = await mesa();
    const { t, id } = await pendente(m);

    const [decisao, edicao] = await emOrdem(
      NO_TITULO(t),
      async () => decidir(m, id, m.ana),
      async () => porCaio(m, t),
    );

    statusDe(decisao, 200);
    expect(recusaDe(edicao)).toMatchObject(ALTERADO);
    expect(await situacaoDo(t.id)).toBe(fim);
  });

  it('editar antes → a decisão na solicitação antiga leva 409, sem decidir a nova', async () => {
    const m = await mesa();
    const { t, id } = await pendente(m);

    const [edicao, decisao] = await emOrdem(
      NO_TITULO(t),
      async () => porCaio(m, t),
      async () => aprovar(m, id, m.ana),
    );

    statusDe(edicao, 200);
    expect(recusaDe(decisao)).toMatchObject(ALTERADO);
    expect(await decisoesDa(id)).toEqual([]);
    expect(await situacaoDo(t.id)).toBe('aguardando_aprovacao pendente 0');
  });

  it('1º de dois níveis antes → a edição passa e recomeça do nível 1, sem a decisão', async () => {
    const m = await mesa([[['ana']], [['bia']]]);
    const { t, id } = await pendente(m);

    const [decisao, edicao] = await emOrdem(
      NO_TITULO(t),
      async () => aprovar(m, id, m.ana),
      async () => porCaio(m, t),
    );

    statusDe(decisao, 200);
    statusDe(edicao, 200);
    const { solicitacoes } = await fotografar(t.id);
    expect(solicitacoes.map((s) => [s.status, s.nivel, s.decisoes])).toEqual([
      ['substituida', 2, 1],
      ['pendente', 1, 0],
    ]);
  });
});

describe('Decidir × cancelar', () => {
  it('aprovar antes → o cancelamento leva 409; o título fica aprovado', async () => {
    const m = await mesa();
    const { t, id } = await pendente(m);

    const [decisao, cancelamento] = await emOrdem(
      NO_TITULO(t),
      async () => aprovar(m, id, m.ana),
      async () => cancelarNa(m, t),
    );

    statusDe(decisao, 200);
    expect(recusaDe(cancelamento)).toMatchObject(ALTERADO);
    expect(await situacaoDo(t.id)).toBe('aberto aprovada 1');
  });

  it('cancelar antes → a decisão leva 409, sem decisão gravada', async () => {
    const m = await mesa();
    const { t, id } = await pendente(m);

    const [cancelamento, decisao] = await emOrdem(
      NO_TITULO(t),
      async () => cancelarNa(m, t),
      async () => aprovar(m, id, m.ana),
    );

    statusDe(cancelamento, 200);
    expect(recusaDe(decisao)).toMatchObject(ALTERADO);
    expect(await situacaoDo(t.id)).toBe('cancelado cancelada 0');
  });
});

describe('Decidir × mudar o vínculo de quem decide', () => {
  const MUDANCAS = [
    ['suspender', suspenderAna],
    ['negar titulos.aprovar', negarAAna],
  ] as const;

  it.each(MUDANCAS)('a decisão antes de %s → a equipe espera; as duas passam', async (_caso, mudar) => {
    const m = await mesa();
    const { t, id } = await pendente(m);

    const [decisao, mudanca] = await emOrdem(
      NA_ABERTURA,
      async () => aprovar(m, id, m.ana),
      async () => mudar(m),
    );

    statusDe(decisao, 200);
    statusDe(mudanca, 200);
    expect(await situacaoDo(t.id)).toBe('aberto aprovada 1');
  });

  it.each(MUDANCAS)('%s antes → a decisão espera, relê o vínculo e leva 403', async (_caso, mudar) => {
    const m = await mesa();
    const { t, id } = await pendente(m);

    const [mudanca, decisao] = await emOrdem(
      NA_AUDITORIA,
      async () => mudar(m),
      async () => aprovar(m, id, m.ana),
    );

    statusDe(mudanca, 200);
    const detalhes = { permissao: 'titulos.aprovar' };
    expect(recusaDe(decisao)).toMatchObject({ status: 403, codigo: 'sem_permissao', detalhes });
    expect(await situacaoDo(t.id)).toBe('aguardando_aprovacao pendente 0');
    await ok(aprovar(m, id, m.bia));
  });
});

/** Tudo o que pode acontecer com um título em aprovação, solto. */
const ataques = (m: Mesa, { t, id }: EmDecisao): Promise<Response>[] => [
  aprovar(m, id, m.ana),
  rejeitar(m, id, m.bia),
  mudarVencimento(m, { t, por: m.davi }),
  cancelarNa(m, t),
];

const FINAIS_POSSIVEIS = [
  'aberto aprovada 1',
  'rejeitado rejeitada 1',
  'aguardando_aprovacao pendente 0',
  'cancelado cancelada 0',
];

describe('Tudo ao mesmo tempo', () => {
  it('quatro títulos: decidir, editar, cancelar e suspender soltos → sem 500 nem divergência', async () => {
    const m = await mesa();
    const pendentes: EmDecisao[] = [];
    for (const valor of ['9000.00', '9000.01', '9000.02', '9000.03']) {
      pendentes.push(await pendente(m, valor));
    }

    const respostas = await Promise.all([...pendentes.flatMap((p) => ataques(m, p)), suspenderAna(m)]);

    // 401: a suspensão derruba a sessão de Ana, que pode chegar depois.
    const inesperadas = respostas.map((r) => r.status).filter((s) => ![200, 401, 403, 409].includes(s));
    expect(inesperadas).toEqual([]);
    for (const { t } of pendentes) expect(FINAIS_POSSIVEIS).toContain(await situacaoDo(t.id));
    const { rowCount } = await dono.query(
      `select 1 from titulos where organizacao_id = $1 and (status = 'aberto') <> (aprovado_em is not null)`,
      [m.ref.empresa],
    );
    expect(rowCount).toBe(0);
  });
});
