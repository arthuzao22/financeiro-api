// S5.4c · corridas entre lançar ou editar título e desligar o módulo `aprovacoes` (D64 a, j): a trava
// consultiva, nos dois sentidos, sem impasse nem 500, e o limite de espera da exclusiva (2 s). As
// pausas são por trava, sem sleep fixo.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { montarRetiradaDoModulo } from '../../../composicao/aprovacoes.js';
import { dono, encerrarPools, esperarQuemEspera } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { banco, criarGrupo, criarPlano, encerrarTudo, erroDe } from '../../auth/__tests__/cenario-de-auth.js';
import { lancar, lancarOk } from '../../titulos/__tests__/apoio-de-alcada.js';
import {
  type Comando,
  comPausa,
  NA_ABERTURA,
  quemEspera,
  statusDe,
} from '../../titulos/__tests__/apoio-de-corridas.js';
import { editar, ler, manual, parcela, parcelaEm } from '../../titulos/__tests__/apoio-de-edicao.js';
import { type Titulo, tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  acessoDe,
  type CenaDaRetirada,
  cenaDaRetirada,
  COM_ACESSO,
  conferirRecusa,
  desligar,
  editarPlano,
  empresaComRegra,
  incluirNoGrupo,
  OUTRO,
  pendente,
  SEM_ACESSO,
} from './apoio-de-retirada.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Para a plataforma já com a trava do módulo, ao ler o plano novo. */
const NO_PLANO = (c: CenaDaRetirada): Comando => [
  'select 1 from planos where id = $1 for update',
  [c.planoSem],
];

/** O vencimento muda: campo sensível, com a justificativa que o aprovado exige. */
async function editarVencimento(c: CenaDaRetirada, t: Titulo): Promise<Response> {
  const parcelamento = manual(parcela(t.valorTotal, '2027-04-20', parcelaEm(t, 0).id));
  const corpo = { versao: t.versao, parcelamento, justificativa: 'Fornecedor adiou a cobrança' };
  return editar(c.app, c.ref.sessao, { id: t.id, corpo });
}

type Acao = () => Promise<Response>;

/** `primeira` para na pausa segurando a trava do módulo; `segunda` espera por ela; as duas concluem. */
async function emOrdem(pausa: Comando, primeira: Acao, segunda: Acao): Promise<[Response, Response]> {
  return comPausa([pausa], async ({ pid, soltar }) => {
    const antes = primeira();
    const pidDaPrimeira = await quemEspera(pid);
    const depois = segunda();
    await esperarQuemEspera(pidDaPrimeira);
    await soltar();
    return Promise.all([antes, depois]);
  });
}

const um = (organizacaoId: string): { organizacaoId: string; titulos: number }[] => [
  { organizacaoId, titulos: 1 },
];

describe('Lançar × desligar', () => {
  it('o lançamento vem antes → 201 em aprovação; desligar espera, vê o título e é recusado', async () => {
    const c = await cenaDaRetirada();

    const [lancado, desligado] = await emOrdem(
      NA_ABERTURA,
      async () => lancar(c, '9000.00'),
      async () => desligar(c),
    );

    expect(tituloDe(statusDe(lancado, 201)).status).toBe('aguardando_aprovacao');
    conferirRecusa(desligado, um(c.empresa));
    expect(await acessoDe(c)).toEqual(COM_ACESSO);
  });

  it('desligar vem antes → 200; o lançamento espera, relê os módulos e nasce aberto', async () => {
    const c = await cenaDaRetirada();

    const [desligado, lancado] = await emOrdem(
      NO_PLANO(c),
      async () => desligar(c),
      async () => lancar(c, '9000.00'),
    );

    statusDe(desligado, 200);
    expect(tituloDe(statusDe(lancado, 201)).status).toBe('aberto');
    expect(await acessoDe(c)).toEqual(SEM_ACESSO);
  });
});

describe('Editar título × desligar, sem impasse', () => {
  it.each(['em aprovação', 'aprovado'])(
    '%s: a edição vem antes → 200 em aprovação; desligar é recusado',
    async (estado) => {
      const c = await cenaDaRetirada();
      const t = estado === 'aprovado' ? await aprovado(c) : await pendente(c);

      const [editado, desligado] = await emOrdem(
        NA_ABERTURA,
        async () => editarVencimento(c, t),
        async () => desligar(c),
      );

      expect(tituloDe(statusDe(editado, 200)).status).toBe('aguardando_aprovacao');
      conferirRecusa(desligado, um(c.empresa));
    },
  );

  it('em aprovação, desligar vem antes → recusado; a edição, com o título travado, espera e reinicia', async () => {
    const c = await cenaDaRetirada();
    const t = await pendente(c);

    const [desligado, editado] = await emOrdem(
      NO_PLANO(c),
      async () => desligar(c),
      async () => editarVencimento(c, t),
    );

    conferirRecusa(desligado, um(c.empresa));
    expect(tituloDe(statusDe(editado, 200)).status).toBe('aguardando_aprovacao');
  });

  it('aprovado, desligar vem antes → 200; a edição espera e o título segue aberto, sem a marca', async () => {
    const c = await cenaDaRetirada();
    const t = await aprovado(c);

    const [desligado, editado] = await emOrdem(
      NO_PLANO(c),
      async () => desligar(c),
      async () => editarVencimento(c, t),
    );

    statusDe(desligado, 200);
    expect(tituloDe(statusDe(editado, 200))).toMatchObject({ status: 'aberto', aprovadoEm: null });
  });
});

async function aprovado(c: CenaDaRetirada): Promise<Titulo> {
  const t = await pendente(c);
  await levarTituloA(t.id, 'aberto', '2027-01-02T10:00:00.000Z');
  return tituloDe(await ler(c, t.id));
}

const semEscrita = async (): Promise<void> => Promise.resolve();

describe('Limite de espera da exclusiva', () => {
  it('lançamento preso → 409 modulo_em_uso; o lançamento de OUTRA empresa só espera e passa', async () => {
    const c = await cenaDaRetirada();
    const outra = await empresaComRegra();

    const [preso, desligado, daOutra] = await comPausa([NA_ABERTURA], async ({ pid, soltar }) => {
      const lancando = lancar(c, '9000.00');
      const pidDoLancamento = await quemEspera(pid);
      const desligando = desligar(c);
      const pidDaPlataforma = await quemEspera(pidDoLancamento);
      // Abaixo da regra: não abre solicitação, então só a fila da trava do módulo a segura.
      const lancandoNaOutra = lancar(outra, '10.00');
      await esperarQuemEspera(pidDaPlataforma);
      const concluidos = [await desligando, await lancandoNaOutra] as const;
      await soltar();
      return [await lancando, ...concluidos] as const;
    });

    expect([desligado.status, erroDe(desligado).codigo, erroDe(desligado).detalhes]).toEqual([
      409,
      'modulo_em_uso',
      { modulo: 'aprovacoes' },
    ]);
    statusDe(daOutra, 201);
    statusDe(preso, 201);
    expect(await acessoDe(c)).toEqual(COM_ACESSO);
  });

  it('modulo_em_uso não deixa efeito: solto o lançamento, desligar de novo passa', async () => {
    const c = await cenaDaRetirada();
    const deOutroLancamento: Comando = [
      `select pg_advisory_xact_lock_shared(hashtext('modulo_aprovacoes'), 0)`,
    ];

    const emUso = await comPausa([deOutroLancamento], async () => desligar(c));
    const depois = await desligar(c);

    expect(erroDe(emUso).codigo).toBe('modulo_em_uso');
    statusDe(depois, 200);
  });

  it('com a trava na mão, linha da empresa presa → modulo_em_uso em ~2 s, sem efeito', async () => {
    const c = await cenaDaRetirada();
    const { grupoId } = await criarGrupo();
    const daEmpresa: Comando = ['select 1 from organizacoes where id = $1 for update', [c.empresa]];

    const emUso = await comPausa([daEmpresa], async () => incluirNoGrupo(c, grupoId));

    expect([emUso.status, erroDe(emUso).codigo]).toEqual([409, 'modulo_em_uso']);
    statusDe(await incluirNoGrupo(c, grupoId), 200);
  });

  it('com a trava na mão, linha do plano presa → modulo_em_uso, não 500', async () => {
    const c = await cenaDaRetirada();
    const plano = await criarPlano(['aprovacoes', OUTRO]);
    const corpo = { versao: 1, modulos: [OUTRO] };

    const doPlano: Comando = ['select 1 from planos where id = $1 for update', [plano]];
    const emUso = await comPausa([doPlano], async () => editarPlano(c, plano, corpo));

    expect([emUso.status, erroDe(emUso).codigo]).toEqual([409, 'modulo_em_uso']);
    statusDe(await editarPlano(c, plano, corpo), 200);
  });

  it.each(['0', '7s'])('lock_timeout anterior (%s) volta quando a proteção termina', async (anterior) => {
    const c = await cenaDaRetirada();
    const escopo = { tipo: 'empresa', id: c.empresa } as const;

    const valor = await banco.comAdmin({ usuarioId: c.adminId }, async (tx) => {
      await tx.$executeRaw`select set_config('lock_timeout', ${anterior}, true)`;
      await montarRetiradaDoModulo().protegendo(tx, escopo, semEscrita);
      return tx.$queryRaw<{ valor: string }[]>`select current_setting('lock_timeout') as valor`;
    });

    expect(valor).toEqual([{ valor: anterior }]);
  });
});

describe('Tudo ao mesmo tempo', () => {
  it('lançamentos, edição e desligar soltos → sem 500 nem impasse; desligado nunca com pendente', async () => {
    const c = await cenaDaRetirada();
    const t = await lancarOk(c, '10.00');

    const [desligado, editado, ...lancados] = await Promise.all([
      desligar(c),
      editarVencimento(c, t),
      ...['9000.00', '9000.01', '9000.02', '9000.03'].map(async (valor) => lancar(c, valor)),
    ]);

    statusDe(editado, 200);
    for (const lancado of lancados) statusDe(lancado, 201);
    const { rows } = await dono.query<{ pendentes: number }>(
      `select count(*)::int as pendentes from titulos
        where organizacao_id = $1 and status = 'aguardando_aprovacao'`,
      [c.empresa],
    );
    const pendentes = rows[0]?.pendentes ?? -1;
    if (desligado.status === 200) expect(pendentes).toBe(0);
    else expect(['titulos_aguardando_aprovacao', 'modulo_em_uso']).toContain(erroDe(desligado).codigo);
  });
});
