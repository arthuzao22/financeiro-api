// S5.4a · corridas do POST /titulos com alçada (RN-09, D60 f, D62 c): regra que muda no meio, nos dois
// sentidos, módulo que sai ou entra no meio e lançamentos simultâneos. Nenhuma pode virar 500 nem deixar
// título e solicitação contando histórias diferentes. As esperas são por trava (sem sleep fixo).
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { porPapel, type RegraDoCenario } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import {
  dono,
  encerrarPools,
  esperarQuemEspera,
  inserirAnalitica,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { alterar } from '../../aprovacoes/__tests__/apoio-de-regras.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import {
  cenaDaAlcada,
  type CenaDaAlcada,
  conferirAlcada,
  lancar,
  lancarOk,
  regraNa,
  solicitacoesNa,
} from './apoio-de-alcada.js';
import { tituloDe } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Uma transação do dono aberta pelo teste: segura o que `travar` pegou até o `soltar`. */
interface Pausa {
  readonly pid: number;
  readonly soltar: (fim?: 'commit' | 'rollback') => Promise<void>;
}

type Comando = readonly [sql: string, valores?: unknown[]];

async function comPausa<T>(comandos: readonly Comando[], corrida: (pausa: Pausa) => Promise<T>): Promise<T> {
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
async function quemEspera(pid: number): Promise<number> {
  await esperarQuemEspera(pid);
  const { rows } = await dono.query<{ pid: number }>(
    'select pid from pg_stat_activity where $1::int = any(pg_blocking_pids(pid)) limit 1',
    [pid],
  );
  return rows[0]?.pid ?? 0;
}

const statusDe = (resposta: Response, status: number): Response => {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(status);
  return resposta;
};

/** PATCH da regra pela rota, na versão 1, pelo administrador da cena. */
async function patch(cena: CenaDaAlcada, regra: RegraDoCenario, mudancas: object): Promise<Response> {
  const { empresa, usuarioId, sessao } = cena.ref;
  const daRegra = { app: cena.app, empresa, usuarioId, sessao };
  return alterar(daRegra, { id: regra.id, corpo: { versao: 1, ...mudancas } });
}

const DOIS_NIVEIS = [porPapel(1, 1, 'aprovador'), porPapel(2, 1, 'admin_empresa')];
/** Os mesmos dois níveis como vão no corpo (a ordem é a posição). */
const TROCA = {
  niveis: [
    { aprovacoesMinimas: 1, papel: 'aprovador' },
    { aprovacoesMinimas: 1, papel: 'admin_empresa' },
  ],
};

describe('A regra muda antes: o lançamento espera e relê', () => {
  it.each<{
    readonly mudanca: string;
    readonly fim: 'commit' | 'rollback';
    readonly nome: string | null;
  }>([
    { mudanca: 'ativo = false', fim: 'commit', nome: null },
    { mudanca: 'valor_minimo = 9000.01', fim: 'commit', nome: null },
    { mudanca: `nome = 'Nova'`, fim: 'commit', nome: 'Nova' },
    { mudanca: 'ativo = false', fim: 'rollback', nome: 'Regra do cenário' },
  ])('$mudanca, $fim → regra do título: $nome', async ({ mudanca, fim, nome }) => {
    const cena = await cenaDaAlcada();
    const regra = await regraNa(cena);
    const update = `update regras_aprovacao set ${mudanca}, versao = versao + 1 where id = $1`;

    const resposta = await comPausa([[update, [regra.id]]], async (pausa) => {
      const lancamento = lancar(cena, '9000.00');
      await esperarQuemEspera(pausa.pid);
      await pausa.soltar(fim);
      return lancamento;
    });

    const t = tituloDe(statusDe(resposta, 201));
    await conferirAlcada(cena, t, nome === null ? null : regra);
    expect(t.aprovacao?.regra.nome ?? null).toBe(nome);
  });

  it('PATCH pela rota parado na troca dos níveis → os dois concluem; o retrato tem os níveis novos', async () => {
    const cena = await cenaDaAlcada();
    const regra = await regraNa(cena);
    const niveis = 'select 1 from regra_niveis where regra_id = $1 for update';

    const [alterada, criada] = await comPausa([[niveis, [regra.id]]], async (pausa) => {
      const alteracao = patch(cena, regra, TROCA);
      const pidDoPatch = await quemEspera(pausa.pid);
      const lancamento = lancar(cena, '9000.00');
      await esperarQuemEspera(pidDoPatch);
      await pausa.soltar();
      return Promise.all([alteracao, lancamento]);
    });

    statusDe(alterada, 200);
    await conferirAlcada(cena, tituloDe(statusDe(criada, 201)), regra);
    expect(await solicitacoesNa(cena.ref.empresa)).toMatchObject([
      { regra_snapshot: { niveis: DOIS_NIVEIS } },
    ]);
  });
});

/** Para o lançamento ao abrir a solicitação, com as regras já travadas (leituras seguem livres). */
const NA_ABERTURA: Comando = ['lock table solicitacoes_aprovacao in share mode'];

describe('O lançamento vem antes: a mudança da regra espera o título', () => {
  it.each<[string, object]>([
    ['trocar os níveis', TROCA],
    ['desativar', { ativo: false }],
  ])('%s → 201 com o retrato antigo e PATCH 200', async (_caso, mudancas) => {
    const cena = await cenaDaAlcada();
    const regra = await regraNa(cena);

    const [criada, alterada] = await comPausa([NA_ABERTURA], async (pausa) => {
      const lancamento = lancar(cena, '9000.00');
      const pidDoTitulo = await quemEspera(pausa.pid);
      const alteracao = patch(cena, regra, mudancas);
      await esperarQuemEspera(pidDoTitulo);
      await pausa.soltar();
      return Promise.all([lancamento, alteracao]);
    });

    statusDe(alterada, 200);
    await conferirAlcada(cena, tituloDe(statusDe(criada, 201)), regra);
    expect(await solicitacoesNa(cena.ref.empresa)).toMatchObject([
      { regra_snapshot: { niveis: regra.niveis } },
    ]);
  });

  it('lançamentos e desativação soltos → tudo conclui e cada título combina com a própria solicitação', async () => {
    const cena = await cenaDaAlcada();
    const regra = await regraNa(cena);
    const valores = ['9000.00', '9000.01', '9000.02', '9000.03'];

    const [alterada, ...criadas] = await Promise.all([
      patch(cena, regra, { ativo: false }),
      ...valores.map(async (valor) => lancar(cena, valor)),
    ]);

    statusDe(alterada, 200);
    for (const criada of criadas) {
      const t = tituloDe(statusDe(criada, 201));
      await conferirAlcada(cena, t, t.status === 'aberto' ? null : regra);
    }
    await conferirAlcada(cena, await lancarOk(cena, '9000.04'), null);
  });
});

describe('Lançamentos simultâneos pela mesma regra', () => {
  it('um título parado no meio da criação não segura o outro', async () => {
    const cena = await cenaDaAlcada();
    const regra = await regraNa(cena);
    // As mesmas travas que outro lançamento, ainda sem COMMIT, segura.
    const deOutroLancamento: Comando[] = [
      [`select pg_advisory_xact_lock_shared(hashtext('modulo_aprovacoes'), 0)`],
      ['select id from regras_aprovacao where organizacao_id = $1 for share', [cena.ref.empresa]],
    ];

    await comPausa(deOutroLancamento, async () => {
      await conferirAlcada(cena, await lancarOk(cena, '9000.00'), regra);
    });
  });

  it('dois POST ao mesmo tempo → dois 201, uma solicitação para cada', async () => {
    const cena = await cenaDaAlcada();
    const regra = await regraNa(cena);

    const respostas = await Promise.all([lancar(cena, '9000.00'), lancar(cena, '9000.01')]);

    for (const r of respostas) await conferirAlcada(cena, tituloDe(statusDe(r, 201)), regra);
    expect(await solicitacoesNa(cena.ref.empresa)).toHaveLength(2);
  });
});

const EXCLUSIVA: Comando = [`select pg_advisory_xact_lock(hashtext('modulo_aprovacoes'), 0)`];

/** Muda o fim da assinatura, como a plataforma (S5.4c) fará sob a trava exclusiva. */
const vigenteAte = (cena: CenaDaAlcada, ate: string): Comando => [
  `update assinaturas_plataforma set vigente_ate = ${ate} where id = $1`,
  [cena.assinaturaId],
];

describe('Módulo que muda no meio (trava consultiva)', () => {
  it('a plataforma tira o módulo → o lançamento espera, relê os módulos e nasce aberto', async () => {
    const cena = await cenaDaAlcada();
    await regraNa(cena);

    const resposta = await comPausa([EXCLUSIVA, vigenteAte(cena, 'current_date - 2')], async (pausa) => {
      const lancamento = lancar(cena, '9000.00');
      await esperarQuemEspera(pausa.pid);
      await pausa.soltar();
      return lancamento;
    });

    await conferirAlcada(cena, tituloDe(statusDe(resposta, 201)), null);
  });

  it('a retirada foi desfeita → o lançamento espera e nasce em aprovação', async () => {
    const cena = await cenaDaAlcada();
    const regra = await regraNa(cena);

    const resposta = await comPausa([EXCLUSIVA, vigenteAte(cena, 'current_date - 2')], async (pausa) => {
      const lancamento = lancar(cena, '9000.00');
      await esperarQuemEspera(pausa.pid);
      await pausa.soltar('rollback');
      return lancamento;
    });

    await conferirAlcada(cena, tituloDe(statusDe(resposta, 201)), regra);
  });

  it('título a receber não espera a trava', async () => {
    const cena = await cenaDaAlcada();
    const receita = await inserirAnalitica({ organizacaoId: cena.ref.empresa, natureza: 'receita' });
    const linhas = [{ categoriaId: receita, valor: '9000.00' }];
    const aReceber = { tipo: 'receber', rateio: { modo: 'valor', linhas } };

    await comPausa([EXCLUSIVA], async () => {
      await conferirAlcada(cena, await lancarOk(cena, '9000.00', aReceber), null);
    });
  });

  it('com um lançamento no meio, a trava exclusiva não é concedida; depois do COMMIT, é', async () => {
    const cena = await cenaDaAlcada();
    const regra = await regraNa(cena);
    const concedida = async (): Promise<boolean | undefined> => {
      const { rows } = await dono.query<{ ok: boolean }>(
        `select pg_try_advisory_xact_lock(hashtext('modulo_aprovacoes'), 0) as ok`,
      );
      return rows[0]?.ok;
    };

    const resposta = await comPausa([NA_ABERTURA], async (pausa) => {
      const lancamento = lancar(cena, '9000.00');
      await esperarQuemEspera(pausa.pid);
      expect(await concedida()).toBe(false);
      await pausa.soltar();
      return lancamento;
    });

    await conferirAlcada(cena, tituloDe(statusDe(resposta, 201)), regra);
    expect(await concedida()).toBe(true);
  });
});
