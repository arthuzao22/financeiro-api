// S5.7 (QA) · R44: reenviar ao mesmo tempo que outro reenvio, editar, cancelar, mudar a regra, desligar o
// módulo e suspender quem reenvia, nos dois sentidos (RN-08, RN-09, D61 f, D64). As pausas são por trava, sem
// sleep fixo; nunca duas pendentes, nunca aberto com regra aplicável, nunca 500.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { mudarVencimento } from '../../aprovacoes/__tests__/apoio-de-decisoes.js';
import { mudarRegra, resumoDo } from '../../aprovacoes/__tests__/apoio-de-lote.js';
import {
  type CenaDaRetirada,
  conferirRecusa,
  desligar,
  OUTRO,
} from '../../aprovacoes/__tests__/apoio-de-retirada.js';
import { criarPlano, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { suspender } from '../../equipe/__tests__/cenario-de-equipe.js';
import { criarAdmin, entrarComoAdmin } from '../../plataforma/__tests__/cenario-de-plataforma.js';
import { cancelar, MOTIVO } from './apoio-de-cancelamento.js';
import { type Comando, emOrdem, NA_ABERTURA, statusDe } from './apoio-de-corridas.js';
import { comTotal, fotografar } from './apoio-de-edicao-com-alcada.js';
import { editar, recusaDe } from './apoio-de-edicao.js';
import {
  corrigirValor,
  type MesaDoReenvio,
  mesaDoReenvio,
  reenviar,
  tituloRejeitado,
} from './apoio-de-reenvio.js';
import type { Titulo } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const NO_TITULO = (t: Titulo): Comando => ['select 1 from titulos where id = $1 for update', [t.id]];
const NA_AUDITORIA: Comando = ['lock table auditoria_logs in share mode'];

const porCaio = async (m: MesaDoReenvio, t: Titulo): Promise<Response> => reenviar(m, t, { por: m.caio });
const editarAgora = async (m: MesaDoReenvio, t: Titulo): Promise<Response> =>
  mudarVencimento(m, { t, por: m.eva });
const cancelarAgora = async (m: MesaDoReenvio, t: Titulo): Promise<Response> =>
  cancelar(m, { id: t.id, corpo: { versao: t.versao, justificativa: MOTIVO } });

const REJEITADO = ['rejeitado', 'rejeitada 1 1'];
const PENDENTE = ['aguardando_aprovacao', 'rejeitada 1 1', 'pendente 1 0'];
const DISPENSADO = ['aberto', 'rejeitada 1 1', 'dispensada null 0'];

/** O rejeitado de R$ 9.000,00, que cai na regra, ou corrigido para R$ 4.000,00, que não cai. */
async function partida(valor: '9000.00' | '4000.00'): Promise<{ m: MesaDoReenvio; t: Titulo }> {
  const m = await mesaDoReenvio();
  const t = await tituloRejeitado(m);
  return { m, t: valor === '9000.00' ? t : await corrigirValor(m, t, valor) };
}

const CAMINHOS = [
  ['9000.00', PENDENTE],
  ['4000.00', DISPENSADO],
] as const;

describe('Reenvio × reenvio, edição e cancelamento', () => {
  it.each(CAMINHOS)(
    '%s: o segundo reenvio espera e recebe 409; uma solicitação nova só',
    async (valor, fim) => {
      const { m, t } = await partida(valor);
      const [primeiro, segundo] = await emOrdem(
        NO_TITULO(t),
        async () => porCaio(m, t),
        async () => reenviar(m, t, { por: m.eva }),
      );
      statusDe(primeiro, 200);
      expect(recusaDe(segundo)).toMatchObject({ status: 409, codigo: 'transicao_invalida' });
      expect(await resumoDo(t.id)).toEqual(fim);
    },
  );

  it.each<readonly [string, typeof editarAgora, string, readonly string[]]>([
    ['editar', editarAgora, 'estado_alterado', REJEITADO],
    ['cancelar', cancelarAgora, 'transicao_invalida', ['cancelado', 'rejeitada 1 1']],
  ])('%s antes → o reenvio recebe 409', async (...caso) => {
    const [, antes, codigo, fim] = caso;
    const { m, t } = await partida('9000.00');
    const [primeira, reenvio] = await emOrdem(
      NO_TITULO(t),
      async () => antes(m, t),
      async () => porCaio(m, t),
    );
    statusDe(primeira, 200);
    expect(recusaDe(reenvio)).toMatchObject({ status: 409, codigo });
    expect(await resumoDo(t.id)).toEqual(fim);
  });

  it('subir o valor antes de reenviar o que seria dispensado → 409; nunca abre com R$ 9.000,00', async () => {
    const { m, t } = await partida('4000.00');
    const [, reenvio] = await emOrdem(
      NO_TITULO(t),
      async () => corrigirCru(m, t),
      async () => porCaio(m, t),
    );
    expect(recusaDe(reenvio)).toMatchObject({ status: 409, codigo: 'estado_alterado' });
    expect(await resumoDo(t.id)).toEqual(REJEITADO);
  });

  it.each([
    ['editar', editarAgora],
    ['cancelar', cancelarAgora],
  ])('reenviar antes de %s → a outra, com a versão velha, recebe 409', async (_nome, depois) => {
    const { m, t } = await partida('9000.00');
    const [reenvio, segunda] = await emOrdem(
      NO_TITULO(t),
      async () => porCaio(m, t),
      async () => depois(m, t),
    );
    statusDe(reenvio, 200);
    expect(recusaDe(segunda)).toMatchObject({ status: 409, codigo: 'estado_alterado' });
    expect(await resumoDo(t.id)).toEqual(PENDENTE);
  });
});

/** Volta a R$ 9.000,00, sem conferir a resposta. */
async function corrigirCru(m: MesaDoReenvio, t: Titulo): Promise<Response> {
  const corpo = { versao: t.versao, ...comTotal(t, '9000.00') };
  return editar(m.app, m.caio.sessao, { id: t.id, corpo });
}

describe('Reenvio × mudar a regra', () => {
  it.each<readonly [string, '9000.00' | '4000.00', object, string | null, readonly string[]]>([
    ['desativar', '9000.00', { ativo: false }, 'sem_regra_aplicavel', REJEITADO],
    ['baixar o mínimo até alcançar o título', '4000.00', { valorMinimo: '1000.00' }, null, PENDENTE],
  ])('%s antes → o reenvio espera e vê a regra nova', async (...caso) => {
    const [, valor, mudanca, codigo, fim] = caso;
    const { m, t } = await partida(valor);
    const [regra, reenvio] = await emOrdem(
      NA_AUDITORIA,
      async () => mudarRegra(m, mudanca),
      async () => porCaio(m, t),
    );
    statusDe(regra, 200);
    if (codigo === null) statusDe(reenvio, 200);
    else expect(recusaDe(reenvio)).toMatchObject({ status: 422, codigo });
    expect(await resumoDo(t.id)).toEqual(fim);
  });

  it.each(CAMINHOS)('%s: reenviar antes → a mudança da regra espera; as duas passam', async (valor, fim) => {
    const { m, t } = await partida(valor);
    const respostas = await emOrdem(
      NA_ABERTURA,
      async () => porCaio(m, t),
      async () => mudarRegra(m, { ativo: false }),
    );
    for (const resposta of respostas) statusDe(resposta, 200);
    expect(await resumoDo(t.id)).toEqual(fim);
  });
});

/** A mesa com um administrador da plataforma e um plano sem o módulo. */
async function comPlataforma(m: MesaDoReenvio): Promise<CenaDaRetirada> {
  const { id: adminId, email } = await criarAdmin();
  const admin = await entrarComoAdmin(m.app, email);
  return { ...m, empresa: m.ref.empresa, adminId, admin, planoSem: await criarPlano([OUTRO]) };
}

describe('Reenvio × desligar o módulo', () => {
  /** Para a plataforma já com a trava do módulo, ao ler o plano novo. */
  const NO_PLANO = (c: CenaDaRetirada): Comando => [
    'select 1 from planos where id = $1 for update',
    [c.planoSem],
  ];

  it.each([
    ['9000.00', 'aprovacoes_desligadas', REJEITADO],
    ['4000.00', null, DISPENSADO],
  ] as const)('%s: desligar antes → o reenvio espera e já vê o módulo desligado', async (...caso) => {
    const [valor, codigo, fim] = caso;
    const { m, t } = await partida(valor);
    const c = await comPlataforma(m);
    const [desligado, reenvio] = await emOrdem(
      NO_PLANO(c),
      async () => desligar(c),
      async () => porCaio(m, t),
    );
    statusDe(desligado, 200);
    if (codigo === null) statusDe(reenvio, 200);
    else expect(recusaDe(reenvio)).toMatchObject({ status: 422, codigo });
    expect(await resumoDo(t.id)).toEqual(fim);
  });

  it('reenviar antes → desligar espera, vê o título aguardando e é recusado', async () => {
    const { m, t } = await partida('9000.00');
    const c = await comPlataforma(m);
    const [reenvio, desligado] = await emOrdem(
      NA_ABERTURA,
      async () => porCaio(m, t),
      async () => desligar(c),
    );
    statusDe(reenvio, 200);
    conferirRecusa(desligado, [{ organizacaoId: c.empresa, titulos: 1 }]);
    expect(await resumoDo(t.id)).toEqual(PENDENTE);
  });
});

describe('Reenvio × suspender quem reenvia', () => {
  const suspenderBia = async (m: MesaDoReenvio): Promise<Response> =>
    suspender(m.app, m.bia.vinculoId, { sessao: m.caio.sessao, corpo: { versao: 1 } });

  it('suspensa antes → 403 sem_permissao e nada muda', async () => {
    const { m, t } = await partida('9000.00');
    const [suspensao, reenvio] = await emOrdem(
      NA_AUDITORIA,
      async () => suspenderBia(m),
      async () => reenviar(m, t, { por: m.bia }),
    );
    statusDe(suspensao, 200);
    const detalhes = { permissao: 'titulos.editar' };
    expect(recusaDe(reenvio)).toEqual({ status: 403, codigo: 'sem_permissao', detalhes });
    expect(await resumoDo(t.id)).toEqual(REJEITADO);
  });

  it('reenviar antes → a suspensão espera; as duas passam', async () => {
    const { m, t } = await partida('9000.00');
    const respostas = await emOrdem(
      NA_ABERTURA,
      async () => reenviar(m, t, { por: m.bia }),
      async () => suspenderBia(m),
    );
    for (const resposta of respostas) statusDe(resposta, 200);
    expect(await resumoDo(t.id)).toEqual(PENDENTE);
  });
});

/** Só estes finais são possíveis com tudo solto; `aberto` só com R$ 4.000,00. */
function conferirFinal(foto: Awaited<ReturnType<typeof fotografar>>, valor: string): void {
  const pendentes = foto.solicitacoes.filter((s) => s.status === 'pendente');
  expect(pendentes).toHaveLength(foto.status === 'aguardando_aprovacao' ? 1 : 0);
  const possiveis = ['rejeitado', 'cancelado', valor === '4000.00' ? 'aberto' : 'aguardando_aprovacao'];
  expect(possiveis).toContain(foto.status);
}

describe('Soltas', () => {
  it.each(['9000.00', '4000.00'] as const)(
    '%s: dois reenvios, edição, cancelamento e regra desativada ao mesmo tempo, em quatro rodadas',
    async (valor) => {
      for (let rodada = 0; rodada < 4; rodada += 1) {
        const { m, t } = await partida(valor);
        const respostas = await Promise.all([
          porCaio(m, t),
          reenviar(m, t, { por: m.eva }),
          editarAgora(m, t),
          cancelarAgora(m, t),
          mudarRegra(m, { ativo: false }),
        ]);
        for (const { status, body } of respostas) {
          expect([200, 409, 422], JSON.stringify(body)).toContain(status);
        }
        const doTitulo = respostas.slice(0, 4).filter(({ status }) => status === 200);
        expect(doTitulo.length).toBeLessThanOrEqual(1);
        conferirFinal(await fotografar(t.id), valor);
      }
    },
    60_000,
  );
});
