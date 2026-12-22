// S5.5d (QA) · P25: reaplicar a regra ao mesmo tempo que aprovar, editar, cancelar, mudar a regra,
// reaplicar de novo e suspender quem reaplica, nos dois sentidos (RN-08, RN-09, D65). As pausas são por
// trava, sem sleep fixo; nunca 500, impasse nem retrato misturado.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  aprovar,
  type EmDecisao,
  type Mesa,
  mesa,
  mudarVencimento,
  ok,
  pendente,
  rejeitar,
} from '../../aprovacoes/__tests__/apoio-de-decisoes.js';
import {
  mudarRegra,
  novaEva,
  reaplicar,
  resumoDo,
  tituloDoReaplicar,
} from '../../aprovacoes/__tests__/apoio-de-lote.js';
import { dePessoas } from '../../aprovacoes/__tests__/apoio-de-regras.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { suspender } from '../../equipe/__tests__/cenario-de-equipe.js';
import { cancelar, MOTIVO } from './apoio-de-cancelamento.js';
import { type Comando, emOrdem, NA_ABERTURA, statusDe } from './apoio-de-corridas.js';
import { recusaDe } from './apoio-de-edicao.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

type ComEva = Mesa & { readonly eva: Mesa['ana'] };

async function comEva(...niveis: Parameters<typeof mesa>): Promise<ComEva> {
  const m = await mesa(...niveis);
  return { ...m, eva: await novaEva(m) };
}

const NO_TITULO = ({ t }: EmDecisao): Comando => ['select 1 from titulos where id = $1 for update', [t.id]];
const NA_AUDITORIA: Comando = ['lock table auditoria_logs in share mode'];

const porEva = async (m: ComEva, p: EmDecisao): Promise<Response> => reaplicar(m, p, { por: m.eva });
const editar = async (m: ComEva, p: EmDecisao): Promise<Response> =>
  mudarVencimento(m, { t: p.t, por: m.caio });
const cancelarAgora = async (m: ComEva, { t }: EmDecisao): Promise<Response> =>
  cancelar(m, { id: t.id, corpo: { versao: t.versao, justificativa: MOTIVO } });

const REAPLICADO = ['aguardando_aprovacao', 'substituida 1 0', 'pendente 1 0'];

describe('Outra ação antes de reaplicar', () => {
  it.each<readonly [string, (m: ComEva, p: EmDecisao) => Promise<Response>, string, readonly string[]]>([
    [
      'aprovar, que abre',
      async (m, p) => aprovar(m, p.id, m.ana),
      'transicao_invalida',
      ['aberto', 'aprovada 1 1'],
    ],
    [
      'rejeitar',
      async (m, p) => rejeitar(m, p.id, m.ana),
      'transicao_invalida',
      ['rejeitado', 'rejeitada 1 1'],
    ],
    ['cancelar', cancelarAgora, 'transicao_invalida', ['cancelado', 'cancelada 1 0']],
    ['editar', editar, 'estado_alterado', REAPLICADO],
    ['reaplicar', porEva, 'estado_alterado', REAPLICADO],
  ])('%s → 409 e o que veio antes fica', async (...caso) => {
    const [, antes, codigo, fim] = caso;
    const m = await comEva();
    const p = await pendente(m);

    const [primeira, reaplicacao] = await emOrdem(
      NO_TITULO(p),
      async () => antes(m, p),
      async () => reaplicar(m, p, { por: m.caio }),
    );

    statusDe(primeira, 200);
    expect(recusaDe(reaplicacao)).toMatchObject({ status: 409, codigo });
    expect(await resumoDo(p.t.id)).toEqual(fim);
  });

  it('aprovar o 1º de dois níveis → estado_alterado; o nível cumprido não se perde', async () => {
    const m = await comEva([[['ana']], [['bia']]]);
    const p = await pendente(m);

    const [decisao, reaplicacao] = await emOrdem(
      NO_TITULO(p),
      async () => aprovar(m, p.id, m.ana),
      async () => porEva(m, p),
    );

    statusDe(decisao, 200);
    expect(recusaDe(reaplicacao)).toMatchObject({ status: 409, codigo: 'estado_alterado' });
    expect(await resumoDo(p.t.id)).toEqual(['aguardando_aprovacao', 'pendente 2 1']);
  });
});

describe('Reaplicar antes de outra ação', () => {
  it('aprovar a antiga → 409, sem decisão; a nova espera aprovação', async () => {
    const m = await comEva();
    const p = await pendente(m);

    const [reaplicacao, decisao] = await emOrdem(
      NO_TITULO(p),
      async () => porEva(m, p),
      async () => aprovar(m, p.id, m.ana),
    );

    tituloDoReaplicar(reaplicacao);
    expect(recusaDe(decisao)).toMatchObject({ status: 409, codigo: 'estado_alterado' });
    expect(await resumoDo(p.t.id)).toEqual(REAPLICADO);
  });

  it('editar e cancelar passam: a versão do título não mudou, e a solicitação nova é a encerrada', async () => {
    for (const [depois, fim] of [
      [editar, ['aguardando_aprovacao', 'substituida 1 0', 'substituida 1 0', 'pendente 1 0']],
      [cancelarAgora, ['cancelado', 'substituida 1 0', 'cancelada 1 0']],
    ] as const) {
      const m = await comEva();
      const p = await pendente(m);
      const respostas = await emOrdem(
        NO_TITULO(p),
        async () => porEva(m, p),
        async () => depois(m, p),
      );
      for (const resposta of respostas) statusDe(resposta, 200);
      expect(await resumoDo(p.t.id)).toEqual(fim);
    }
  });
});

interface Retrato {
  readonly nome: string;
  readonly niveis: readonly { readonly usuarioIds: readonly string[]; readonly aprovacoesMinimas: number }[];
}

/** Nome da regra e quem aprova cada nível, no retrato da última solicitação. */
async function retratoAtual({ t }: EmDecisao): Promise<unknown> {
  const { rows } = await dono.query<{ retrato: Retrato }>(
    `select regra_snapshot as retrato from solicitacoes_aprovacao where titulo_id = $1 order by numero desc limit 1`,
    [t.id],
  );
  const retrato = rows[0]?.retrato;
  return [retrato?.nome, retrato?.niveis.map((n) => [n.aprovacoesMinimas, n.usuarioIds])];
}

/** A regra vira "Nova", de dois níveis: {Bia} e {Davi}. */
const virarNova = async (m: ComEva): Promise<Response> =>
  mudarRegra(m, { nome: 'Nova', niveis: [m.bia, m.davi].map((q) => dePessoas([q.usuarioId])) });
const ANTIGA = (m: ComEva): unknown => [m.regra.nome, [[1, [m.ana.usuarioId]]]];
const NOVA = (m: ComEva): unknown => ['Nova', [m.bia, m.davi].map((q) => [1, [q.usuarioId]])];

describe('Reaplicar × mudar a regra', () => {
  it('a regra muda antes → o retrato é inteiro o novo', async () => {
    const m = await comEva([[['ana']]]);
    const p = await pendente(m);

    const respostas = await emOrdem(
      NA_AUDITORIA,
      async () => virarNova(m),
      async () => porEva(m, p),
    );

    for (const resposta of respostas) statusDe(resposta, 200);
    expect(await retratoAtual(p)).toEqual(NOVA(m));
  });

  it('reaplicar antes → a mudança espera e o retrato é inteiro o antigo', async () => {
    const m = await comEva([[['ana']]]);
    const p = await pendente(m);

    const respostas = await emOrdem(
      NA_ABERTURA,
      async () => porEva(m, p),
      async () => virarNova(m),
    );

    for (const resposta of respostas) statusDe(resposta, 200);
    expect(await retratoAtual(p)).toEqual(ANTIGA(m));
  });

  it('soltas, várias rodadas → sempre um retrato ou o outro, nunca misturado', async () => {
    const m = await comEva([[['ana']]]);
    const p = await pendente(m);
    const [ana, bia, davi] = [m.ana, m.bia, m.davi].map((q) => q.usuarioId);
    const formas = [
      { nome: 'Um', niveis: [dePessoas([ana ?? ''])] },
      { nome: 'Dois', niveis: [dePessoas([bia ?? '']), dePessoas([davi ?? ''])] },
    ];
    const possiveis = [
      ANTIGA(m),
      ['Um', [[1, [ana]]]],
      [
        'Dois',
        [
          [1, [bia]],
          [1, [davi]],
        ],
      ],
    ];

    let { id } = p;
    for (let rodada = 0; rodada < 8; rodada += 1) {
      const respostas = await Promise.all([
        mudarRegra(m, formas[rodada % 2] ?? {}, rodada + 1),
        reaplicar(m, { t: p.t, id }, { por: m.eva }),
      ]);
      for (const resposta of respostas) statusDe(resposta, 200);
      expect(possiveis).toContainEqual(await retratoAtual(p));
      id = await pendenteAgora(p);
    }
  });
});

async function pendenteAgora({ t }: EmDecisao): Promise<string> {
  const { rows } = await dono.query<{ id: string }>(
    `select id from solicitacoes_aprovacao where titulo_id = $1 and status = 'pendente'`,
    [t.id],
  );
  expect(rows).toHaveLength(1);
  return rows[0]?.id ?? '';
}

describe('Reaplicar × suspender quem reaplica', () => {
  const suspenderEva = async (m: ComEva): Promise<Response> =>
    suspender(m.app, m.eva.vinculoId, { sessao: m.caio.sessao, corpo: { versao: 1 } });

  it('suspensa antes → 403 sem_permissao e nada muda', async () => {
    const m = await comEva();
    const p = await pendente(m);

    const [suspensao, reaplicacao] = await emOrdem(
      NA_AUDITORIA,
      async () => suspenderEva(m),
      async () => porEva(m, p),
    );

    statusDe(suspensao, 200);
    const detalhes = { permissao: 'aprovacoes.configurar' };
    expect(recusaDe(reaplicacao)).toEqual({ status: 403, codigo: 'sem_permissao', detalhes });
    expect(await resumoDo(p.t.id)).toEqual(['aguardando_aprovacao', 'pendente 1 0']);
    await ok(aprovar(m, p.id, m.ana));
  });

  it('reaplicar antes → a suspensão espera; as duas passam', async () => {
    const m = await comEva();
    const p = await pendente(m);

    const respostas = await emOrdem(
      NA_ABERTURA,
      async () => porEva(m, p),
      async () => suspenderEva(m),
    );

    for (const resposta of respostas) statusDe(resposta, 200);
    expect(await resumoDo(p.t.id)).toEqual(REAPLICADO);
  });
});
