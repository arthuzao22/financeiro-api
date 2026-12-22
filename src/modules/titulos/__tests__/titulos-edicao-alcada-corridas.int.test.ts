// S5.4b · corridas do PATCH /titulos/:id com alçada (RN-08, RN-10; D60, D62 c, D64): outra edição,
// cancelamento, regra que muda, módulo que sai e decisão de aprovação (por SQL, na ordem de travas da
// S5.5: título → solicitação). Nenhuma pode virar 500 nem deixar título e solicitação divergentes.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools, esperarQuemEspera } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { decidir } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { cancelar, MOTIVO } from './apoio-de-cancelamento.js';
import {
  type Comando,
  comPausa,
  EXCLUSIVA,
  NA_ABERTURA,
  patch,
  quemEspera,
  statusDe,
  vigenteAte,
} from './apoio-de-corridas.js';
import { editar, editarDurante, recusaDe } from './apoio-de-edicao.js';
import {
  aprovado,
  aprovarNiveis,
  aprovarTudo,
  type CenaDaEdicao,
  cenaDaEdicao,
  comTotal,
  comVencimento,
  emAprovacao,
  fotografar,
  JUSTIFICATIVA,
  lancado,
  T1,
} from './apoio-de-edicao-com-alcada.js';
import type { Titulo } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const estadoP = async (cena: CenaDaEdicao): Promise<Titulo> =>
  emAprovacao(cena, await lancado(cena, '9000.00'));
const estadoA = async (cena: CenaDaEdicao): Promise<Titulo> => aprovado(cena, await lancado(cena, '9000.00'));

const ESTADOS = [
  ['em aprovação', estadoP, 'substituida'],
  ['aprovado', estadoA, 'aprovada'],
] as const;

/** Bia edita na versão de `t`; a justificativa vai sempre (só o aprovado a exige). */
async function daBia(cena: CenaDaEdicao, t: Titulo, corpo: object): Promise<Response> {
  const completo = { versao: t.versao, justificativa: JUSTIFICATIVA, ...corpo };
  return editar(cena.app, cena.bia.ref.sessao, { id: t.id, corpo: completo });
}

const statusDas = async (id: string): Promise<string[]> =>
  (await fotografar(id)).solicitacoes.map((s) => s.status);

describe('Edição × edição', () => {
  it.each(ESTADOS)('%s: duas na mesma versão → 200 e 409; uma solicitação nova só', async (...caso) => {
    const [, estado, anterior] = caso;
    const cena = await cenaDaEdicao();
    const t = await estado(cena);

    const respostas = await Promise.all([
      daBia(cena, t, comTotal(t, '9500.00')),
      daBia(cena, t, comTotal(t, '9600.00')),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await statusDas(t.id)).toEqual([anterior, 'pendente']);
  });
});

describe('Edição × cancelamento', () => {
  it.each(ESTADOS)('%s: um passa e o outro 409; nunca cancelado com pendente', async (_caso, estado) => {
    const cena = await cenaDaEdicao();
    const t = await estado(cena);
    const corpo = { versao: t.versao, justificativa: MOTIVO };

    const [edicao, cancelamento] = await Promise.all([
      daBia(cena, t, comTotal(t, '9500.00')),
      cancelar(cena, { id: t.id, corpo }),
    ]);

    expect([edicao.status, cancelamento.status].sort()).toEqual([200, 409]);
    const { status, solicitacoes } = await fotografar(t.id);
    const pendentes = solicitacoes.filter((s) => s.status === 'pendente').length;
    expect([status, pendentes]).toEqual(
      edicao.status === 200 ? ['aguardando_aprovacao', 1] : ['cancelado', 0],
    );
  });
});

describe('Edição × PATCH de regra (D62 c)', () => {
  it.each([
    ['em aprovação', estadoP, 'dispensada'],
    ['aprovado', estadoA, 'aprovada'],
  ] as const)('%s: a regra é desativada antes → a edição espera, relê e o título abre', async (...caso) => {
    const [, estado, ultima] = caso;
    const cena = await cenaDaEdicao();
    const t = await estado(cena);
    const desativa: Comando = [
      'update regras_aprovacao set ativo = false, versao = versao + 1 where id = $1',
      [cena.r1.id],
    ];

    const resposta = await comPausa([desativa], async (pausa) => {
      const edicao = daBia(cena, t, comTotal(t, '9500.00'));
      await esperarQuemEspera(pausa.pid);
      await pausa.soltar();
      return edicao;
    });

    statusDe(resposta, 200);
    expect(await fotografar(t.id)).toMatchObject({ status: 'aberto', aprovadoEm: null });
    expect(await statusDas(t.id)).toEqual([ultima]);
  });

  it.each(ESTADOS)('%s: a edição vem antes → o PATCH da regra espera; os dois 200', async (...caso) => {
    const [, estado, anterior] = caso;
    const cena = await cenaDaEdicao();
    const t = await estado(cena);

    const [edicao, regra] = await comPausa([NA_ABERTURA], async (pausa) => {
      const editando = daBia(cena, t, comTotal(t, '9500.00'));
      const pidDaEdicao = await quemEspera(pausa.pid);
      const alterando = patch(cena, cena.r1, { ativo: false });
      await esperarQuemEspera(pidDaEdicao);
      await pausa.soltar();
      return Promise.all([editando, alterando]);
    });

    statusDe(edicao, 200);
    statusDe(regra, 200);
    expect(await statusDas(t.id)).toEqual([anterior, 'pendente']);
  });
});

describe('Edição × retirada do módulo (trava consultiva)', () => {
  it('aprovado: a edição espera, relê os módulos e segue aberto', async () => {
    const cena = await cenaDaEdicao();
    const t = await estadoA(cena);

    const resposta = await comPausa([EXCLUSIVA, vigenteAte(cena, 'current_date - 2')], async (pausa) => {
      const edicao = daBia(cena, t, comTotal(t, '9500.00'));
      await esperarQuemEspera(pausa.pid);
      await pausa.soltar();
      return edicao;
    });

    statusDe(resposta, 200);
    expect(await fotografar(t.id)).toMatchObject({ status: 'aberto', aprovadoEm: null });
    expect(await statusDas(t.id)).toEqual(['aprovada']);
  });
});

/** O erro do banco, ou `null` se passou. */
async function erroDe(comando: Promise<unknown>): Promise<unknown> {
  try {
    await comando;
    return null;
  } catch (erro) {
    return erro;
  }
}

const TRAVAR_TITULO = 'select id from titulos where id = $1 for no key update';

describe('Edição × decisão (RN-08, RN-10)', () => {
  it('a última aprovação vem antes → a edição leva 409 e o título fica aprovado', async () => {
    const cena = await cenaDaEdicao();
    const t = await lancado(cena, '9000.00');

    const resposta = await editarDurante(
      async (conexao) => {
        await conexao.query(TRAVAR_TITULO, [t.id]);
        await aprovarTudo(t.id, conexao);
      },
      async () => daBia(cena, t, comTotal(t, '9500.00')),
    );

    expect(recusaDe(resposta)).toMatchObject({ status: 409, codigo: 'estado_alterado' });
    expect(await fotografar(t.id)).toMatchObject({ status: 'aberto', aprovadoEm: T1, editor: null });
    expect(await statusDas(t.id)).toEqual(['aprovada']);
  });

  it('a aprovação do 1º nível vem antes → a edição espera e reinicia; a decisão fica na nº 1', async () => {
    const cena = await cenaDaEdicao();
    const t = await lancado(cena, '9000.00');

    const resposta = await editarDurante(
      async (conexao) => {
        await conexao.query(TRAVAR_TITULO, [t.id]);
        await aprovarNiveis(t.id, 1, conexao);
      },
      async () => daBia(cena, t, comTotal(t, '9500.00')),
    );

    statusDe(resposta, 200);
    const { solicitacoes } = await fotografar(t.id);
    expect(solicitacoes.map((s) => [s.status, s.nivel, s.decisoes])).toEqual([
      ['substituida', 2, 1],
      ['pendente', 1, 0],
    ]);
  });

  it('a edição vem antes → a decisão na solicitação antiga espera e é recusada; nada fica aprovado', async () => {
    const cena = await cenaDaEdicao();
    const t = await lancado(cena, '9000.00');
    const { rows } = await dono.query<{ id: string }>(
      'select id from solicitacoes_aprovacao where titulo_id = $1',
      [t.id],
    );
    const antiga = { organizacaoId: cena.ref.empresa, solicitacaoId: rows[0]?.id ?? '', usuarioId: cena.ana };

    const [edicao, decisao] = await comPausa([NA_ABERTURA], async (pausa) => {
      const editando = daBia(cena, t, comTotal(t, '9500.00'));
      const pidDaEdicao = await quemEspera(pausa.pid);
      const decidindo = erroDe(decidir(antiga));
      await esperarQuemEspera(pidDaEdicao);
      await pausa.soltar();
      return Promise.all([editando, decidindo]);
    });

    statusDe(edicao, 200);
    expect(decisao).toMatchObject({
      code: '42501',
      message: 'aprovacao_decisoes: a solicitação não está pendente',
    });
    const { solicitacoes } = await fotografar(t.id);
    expect(solicitacoes.map((s) => [s.status, s.decisoes])).toEqual([
      ['substituida', 0],
      ['pendente', 0],
    ]);
  });
});

describe('Tudo ao mesmo tempo', () => {
  it('edições de títulos diferentes, lançamento, cancelamento e regra soltos → sem 500 nem impasse', async () => {
    const cena = await cenaDaEdicao();
    const titulos: Titulo[] = [];
    for (const valor of ['9000.00', '9000.01', '9000.02', '9000.03']) {
      titulos.push(await emAprovacao(cena, await lancado(cena, valor)));
    }
    const [aCancelar, ...aEditar] = titulos;
    const cancelado = { id: aCancelar?.id ?? '', corpo: { versao: 1, justificativa: MOTIVO } };

    const respostas = await Promise.all([
      cancelar(cena, cancelado),
      ...aEditar.map(async (t) => daBia(cena, t, comVencimento(t, '2027-04-20'))),
      patch(cena, cena.r1, { ativo: false }),
    ]);

    expect(respostas.map((r) => r.status)).toEqual(respostas.map(() => 200));
    for (const { id } of aEditar) {
      const { status, solicitacoes } = await fotografar(id);
      expect([status, solicitacoes.at(-1)?.status]).toEqual(
        status === 'aberto' ? ['aberto', 'dispensada'] : ['aguardando_aprovacao', 'pendente'],
      );
    }
  });
});
