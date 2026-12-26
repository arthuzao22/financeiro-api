// S6.8 (QA) · transferência e avulsa contra tudo que mexe na mesma conta (baixa simples e múltipla, estornos, PATCH,
// desativação), três contas em ciclo, e a categoria ou o centro alterados pela rota no meio. Nas duas ordens, por
// trava: nenhuma pode dar 5xx (impasse), e o saldo é exato.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools, inserirCentro } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { avulsaNa, travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { baixarVarias, corpoDaMultipla } from '../../baixas/__tests__/apoio-da-baixa-multipla.js';
import { resultado } from '../../baixas/__tests__/apoio-do-comprovante.js';
import { centavosEm, incoerenciasNa, pedirEstorno } from '../../baixas/__tests__/apoio-do-estorno.js';
import { pagando } from '../../baixas/__tests__/apoio-do-lote.js';
import { novaConta, novoTitulo, pagar, pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { agirNoCentro } from '../../centros-de-custo/__tests__/cenario-de-centros-de-custo.js';
import { agir, alterar as alterarConta } from '../../contas-financeiras/__tests__/cenario-de-contas.js';
import {
  alterar as alterarCategoria,
  postar as postarCategoria,
} from '../../plano-de-contas/__tests__/cenario-de-plano-de-contas.js';
import { type Comando, emOrdem } from '../../titulos/__tests__/apoio-de-corridas.js';
import { type Cena, lancar, novaCena, transferir, transferirOk } from './apoio-das-avulsas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

type Acao = (cena: Cena) => Promise<Response>;

/** Uma escrita na conta disputada (`contaId`) e quanto ela anda, em centavos. */
interface Escrita {
  readonly acao: Acao;
  readonly anda: bigint;
}

const saindo: Acao = async (cena) => transferir(cena);
const chegando: Acao = async (cena) =>
  transferir(cena, { contaOrigemId: cena.outraContaId, contaDestinoId: cena.contaId });
const tarifa: Acao = async (cena) => lancar(cena);
const LANCAMENTOS: readonly Escrita[] = [
  { acao: saindo, anda: -150_000n },
  { acao: chegando, anda: 150_000n },
  { acao: tarifa, anda: -1_090n },
];

const naContaNova = async (base: Cena, saldo = '10000.00'): Promise<Cena> => ({
  ...base,
  contaId: await novaConta(base.empresa, saldo),
});

/** Quem disputa a conta; `preparar` deixa no livro o que ele precisa. */
interface Rival {
  readonly preparar: (cena: Cena) => Promise<Acao>;
  readonly anda: bigint;
  readonly status: string;
}

const RIVAIS: readonly (readonly [string, Rival])[] = [
  [
    'baixa simples',
    {
      preparar: async (cena) => {
        const titulo = await novoTitulo(cena);
        return async () => pagar(cena, { titulo, corpo: { valorPago: '400.00' } });
      },
      anda: -40_000n,
      status: '201',
    },
  ],
  [
    'baixa múltipla',
    {
      preparar: async (cena) => {
        const itens = [
          pagando(await novoTitulo(cena), 0, [100_000n]),
          pagando(await novoTitulo(cena), 0, [30_000n]),
        ];
        return async () => baixarVarias(cena, corpoDaMultipla(cena, itens));
      },
      anda: -130_000n,
      status: '201',
    },
  ],
  [
    'estorno de baixa',
    {
      preparar: async (cena) => {
        const { baixa } = await pagarOk(cena, await novoTitulo(cena), { valorPago: '1000.00' });
        return async () => pedirEstorno(cena, { id: baixa.id });
      },
      anda: 100_000n,
      status: '201',
    },
  ],
  [
    'estorno de avulsa',
    {
      preparar: async (cena) => {
        const id = await avulsaNa(cena);
        return async () => pedirEstorno(cena, { id });
      },
      anda: 1_090n,
      status: '201',
    },
  ],
  [
    'PATCH da conta',
    {
      preparar: async ({ sessao, contaId }) =>
        Promise.resolve(async () =>
          alterarConta(app, sessao, contaId).send({ versao: 1, nome: `Nova ${contaId}` }),
        ),
      anda: 0n,
      status: '200',
    },
  ],
];

describe('transferência e tarifa com outra escrita na mesma conta, nas duas ordens', () => {
  it.each(RIVAIS)('%s: as duas passam, e o saldo é a soma', async (_caso, { preparar, anda, status }) => {
    const base = await novaCena(app);
    for (const lancamento of LANCAMENTOS) {
      for (const rivalAntes of [true, false]) {
        const cena = await naContaNova(base);
        const doRival = await preparar(cena);
        const antes = await centavosEm(cena.contaId);
        const rival = async (): Promise<Response> => doRival(cena);
        const lancado = async (): Promise<Response> => lancamento.acao(cena);
        const ordem = rivalAntes ? ([rival, lancado] as const) : ([lancado, rival] as const);
        const respostas = await emOrdem(travaDaConta(cena.contaId), ...ordem);
        expect(respostas.map(resultado)).toEqual(rivalAntes ? [status, '201'] : ['201', status]);
        expect(await centavosEm(cena.contaId)).toBe(antes + anda + lancamento.anda);
      }
    }
    expect(await incoerenciasNa(base.empresa)).toEqual([]);
  });

  it('tudo solto na mesma conta, dos dois lados: todas passam', async () => {
    const base = await novaCena(app);
    for (let rodada = 0; rodada < 2; rodada += 1) {
      const cena = await naContaNova(base);
      const { entrada } = await transferirOk(cena, { valor: '70.00' });
      const rivais = await Promise.all(RIVAIS.map(async ([, { preparar }]) => preparar(cena)));
      const antes = await centavosEm(cena.contaId);
      const respostas = await Promise.all([
        ...LANCAMENTOS.map(async ({ acao }) => acao(cena)),
        pedirEstorno(cena, { id: entrada.id }),
        ...rivais.map(async (acao) => acao(cena)),
      ]);
      const esperados = ['201', '201', '201', '201', ...RIVAIS.map(([, { status }]) => status)];
      expect(respostas.map(resultado)).toEqual(esperados);
      const andaram = [...LANCAMENTOS, ...RIVAIS.map(([, rival]) => rival)].map(({ anda }) => anda);
      expect(await centavosEm(cena.contaId)).toBe(
        andaram.reduce((soma, anda) => soma + anda, antes + 7_000n),
      );
    }
    expect(await incoerenciasNa(base.empresa)).toEqual([]);
  });
});

describe('a conta muda enquanto o lançamento espera, ou logo depois dele', () => {
  const DESATIVAR: Acao = async ({ sessao, contaId: id }) =>
    agir(app, sessao, { id, acao: 'desativar', versao: 1 });
  const CORTAR: Acao = async ({ sessao, contaId }) =>
    alterarConta(app, sessao, contaId).send({ versao: 1, dataSaldoInicial: '2026-12-21' });
  const LANCADORES: readonly (readonly [string, Acao, string])[] = [
    ['transferência saindo', saindo, '1500.00'],
    ['transferência chegando', chegando, '-1500.00'],
    ['tarifa', tarifa, '10.90'],
  ];

  it.each(LANCADORES)('desativada: %s', async (_caso, lancado, saldoQueZera) => {
    const base = await novaCena(app);
    const correr = async (saldo: string, antes: boolean): Promise<[string[], bigint]> => {
      const cena = await naContaNova(base, saldo);
      const acoes = [async () => DESATIVAR(cena), async () => lancado(cena)] as const;
      const ordem = antes ? acoes : ([acoes[1], acoes[0]] as const);
      const respostas = await emOrdem(travaDaConta(cena.contaId), ...ordem);
      return [respostas.map(resultado), await centavosEm(cena.contaId)];
    };
    expect(await correr('0.00', true)).toEqual([['200', '422 conta_inativa'], 0n]);
    expect((await correr('0.00', false))[0]).toEqual(['201', '422 conta_com_saldo']);
    expect(await correr(saldoQueZera, false)).toEqual([['201', '200'], 0n]);
    expect(await incoerenciasNa(base.empresa)).toEqual([]);
  });

  it.each(LANCADORES)('com o corte adiado: %s', async (_caso, lancado) => {
    const base = await novaCena(app);
    const [a, b] = [await naContaNova(base), await naContaNova(base)];
    const corteAntes = await emOrdem(
      travaDaConta(a.contaId),
      async () => CORTAR(a),
      async () => lancado(a),
    );
    expect(corteAntes.map(resultado)).toEqual(['200', '422 movimentacao_antes_do_corte']);
    expect(await centavosEm(a.contaId)).toBe(1_000_000n);
    const corteDepois = await emOrdem(
      travaDaConta(b.contaId),
      async () => lancado(b),
      async () => CORTAR(b),
    );
    expect(corteDepois.map(resultado)).toEqual(['201', '422 conta_em_uso']);
  });
});

describe('três contas em ciclo: A→B 100,00, B→C 50,00 e C→A 30,00', () => {
  interface Ciclo extends Cena {
    readonly contas: readonly string[];
  }
  async function novoCiclo(): Promise<Ciclo> {
    const cena = await novaCena(app);
    return { ...cena, contas: [cena.contaId, cena.outraContaId, await novaConta(cena.empresa, '0.00')] };
  }
  const VALORES = ['100.00', '50.00', '30.00'];
  const passo = async (ciclo: Ciclo, i: number): Promise<Response> =>
    transferir(ciclo, {
      contaOrigemId: ciclo.contas[i],
      contaDestinoId: ciclo.contas[(i + 1) % 3],
      valor: VALORES[i],
    });
  const saldosDe = async ({ contas }: Ciclo): Promise<bigint[]> => Promise.all(contas.map(centavosEm));

  it('soltas, e depois os três estornos, um por cada ponta', async () => {
    const ciclo = await novoCiclo();
    for (let rodada = 0; rodada < 3; rodada += 1) {
      const idas = await Promise.all([0, 1, 2].map(async (i) => passo(ciclo, i)));
      expect(idas.map(resultado)).toEqual(['201', '201', '201']);
      expect(await saldosDe(ciclo)).toEqual([993_000n, 55_000n, 2_000n]);
      const ids = await ultimasPernas(ciclo.empresa);
      const voltas = await Promise.all(ids.map(async (id) => pedirEstorno(ciclo, { id })));
      expect(voltas.map(resultado)).toEqual(['201', '201', '201']);
      expect(await saldosDe(ciclo)).toEqual([1_000_000n, 50_000n, 0n]);
    }
    expect(await incoerenciasNa(ciclo.empresa)).toEqual([]);
  });

  it('com cada conta presa no começo', async () => {
    const ciclo = await novoCiclo();
    for (const [i, contaId] of ciclo.contas.entries()) {
      // As duas que usam a conta entram em fila; a terceira corre solta, contra as outras duas contas.
      const [[daqui, praCa], solta] = await Promise.all([
        emOrdem(
          travaDaConta(contaId),
          async () => passo(ciclo, i),
          async () => passo(ciclo, (i + 2) % 3),
        ),
        passo(ciclo, (i + 1) % 3),
      ]);
      expect([daqui, praCa, solta].map(resultado)).toEqual(['201', '201', '201']);
    }
    expect(await saldosDe(ciclo)).toEqual([979_000n, 65_000n, 6_000n]);
    expect(await incoerenciasNa(ciclo.empresa)).toEqual([]);
  });
});

/** Uma perna de cada transferência ainda de pé: a de saída numa, a de entrada noutra. */
async function ultimasPernas(empresa: string): Promise<string[]> {
  const { rows } = await dono.query<{ saida: string; entrada: string }>(
    `select (array_agg(m.id) filter (where m.sentido = 'saida'))[1] as saida,
            (array_agg(m.id) filter (where m.sentido = 'entrada'))[1] as entrada
       from movimentacoes m
      where m.organizacao_id = $1 and m.tipo = 'transferencia'
        and not exists (select 1 from movimentacoes e where e.estorno_de_id = m.id)
      group by m.par_id order by m.par_id`,
    [empresa],
  );
  return rows.map(({ saida, entrada }, i) => (i % 2 === 0 ? saida : entrada));
}

describe('a categoria ou o centro mudam pela rota', () => {
  interface Classificada extends Cena {
    readonly centroDeCustoId: string;
  }
  async function comCentro(): Promise<Classificada> {
    const cena = await novaCena(app);
    return { ...cena, centroDeCustoId: await inserirCentro({ organizacaoId: cena.empresa }) };
  }
  type Mudanca = (cena: Classificada) => Promise<Response>;
  const versao = 1;
  const desativarCategoria: Mudanca = async ({ sessao, categoriaId }) =>
    postarCategoria(app, sessao, { caminho: `/categorias/${categoriaId}/desativar`, corpo: { versao } });
  const virarDespesa: Mudanca = async ({ sessao, categoriaId }) =>
    alterarCategoria(app, sessao, {
      caminho: `/categorias/${categoriaId}`,
      corpo: { versao, natureza: 'despesa' },
    });
  const desativarCentro: Mudanca = async ({ sessao, centroDeCustoId: id }) =>
    agirNoCentro(app, sessao, { id, acao: 'desativar', corpo: { versao } });

  /** [mudança, recusa do lançamento que chega depois dela, resposta da mudança que chega depois dele]. */
  const MUDANCAS: readonly (readonly [string, Mudanca, string, string])[] = [
    ['categoria desativada', desativarCategoria, '422 categoria_inativa', '200'],
    ['natureza da categoria', virarDespesa, '422 categoria_natureza_incompativel', '422 categoria_em_uso'],
    ['centro desativado', desativarCentro, '422 centro_custo_inativo', '200'],
  ];
  /** Para quem já gravou o cadastro e vai auditar. */
  const NA_AUDITORIA: Comando = ['lock table auditoria_logs in share mode'];

  it.each(MUDANCAS)('%s: quem chega depois espera e vê a outra', async (...[, mudar, recusa, depois]) => {
    const [a, b] = [await comCentro(), await comCentro()];
    const lancarEm = async (cena: Classificada): Promise<Response> =>
      lancar(cena, { centroDeCustoId: cena.centroDeCustoId });
    const mudancaAntes = await emOrdem(
      NA_AUDITORIA,
      async () => mudar(a),
      async () => lancarEm(a),
    );
    expect(mudancaAntes.map(resultado)).toEqual(['200', recusa]);
    expect(await centavosEm(a.contaId)).toBe(1_000_000n);

    const lancamentoAntes = await emOrdem(
      travaDaConta(b.contaId),
      async () => lancarEm(b),
      async () => mudar(b),
    );
    expect(lancamentoAntes.map(resultado)).toEqual(['201', depois]);
    expect(await centavosEm(b.contaId)).toBe(998_910n);
  });
});
