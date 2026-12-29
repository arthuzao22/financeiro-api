// S7.7a (QA) · cenários 39 a 41 soltos e em repetição, e o que cada corrida deixa gravado: conciliações com itens em
// comum, transferências A→B e B→A estornadas e conciliadas ao mesmo tempo, a mesma chave cinco vezes e a conta
// inativada no meio. Nenhuma pode dar 5xx (impasse) nem gravar pela metade. Dinheiro em centavos.
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { perdasDeAcesso } from '../../auth/__tests__/perdas-de-acesso.js';
import { transferirOk } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { incoerenciasNa, pedirEstorno } from '../../baixas/__tests__/apoio-do-estorno.js';
import { comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  ativasNa,
  auditoriasDaConciliacao,
  avulsa,
  avulsas,
  conciliadaDe,
  conciliar,
  type Lados,
  desfazerImportacao,
  linhas,
  resumo,
  retratoDa,
} from './apoio-da-conciliacao.js';
import { type Cena, noExtrato, novaCenaDeConciliacao, pagamento } from './apoio-das-sugestoes.js';

const RODADAS = 6;
const app = novaApp();
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

type Acao = () => Promise<Response>;

/** Empresa nova a cada três rodadas: são até 30 escritas por minuto por pessoa. Diz se trocou. */
async function trocarDeCena(rodada: number): Promise<boolean> {
  if (rodada === 0 || rodada % 3 !== 0) return false;
  cena = await novaCenaDeConciliacao(app);
  return true;
}

/** Ao mesmo tempo, começando por uma diferente a cada rodada; as respostas, na ordem dada. */
async function soltas(rodada: number, acoes: readonly Acao[]): Promise<string[]> {
  const giro = rodada % acoes.length;
  const giradas = [...acoes.slice(giro), ...acoes.slice(0, giro)];
  const respostas = await Promise.all(giradas.map(async (acao) => acao()));
  const corte = acoes.length - giro;
  return [...respostas.slice(corte), ...respostas.slice(0, corte)].map(resumo);
}

/** Quantos estornos cada movimentação tem, e em quantas conciliações ativas está. */
async function situacaoDas(ids: readonly string[]): Promise<{ estornos: number; ativas: number }[]> {
  const { rows } = await dono.query<{ estornos: number; ativas: number }>(
    `select (select count(*)::int from movimentacoes m where m.estorno_de_id = a.id) as estornos,
            (select count(*)::int from conciliacao_itens i where i.movimentacao_id = a.id and i.ativo) as ativas
       from unnest($1::uuid[]) with ordinality a(id, n) order by a.n`,
    [ids],
  );
  return rows;
}

/**
 * A recusa veio do service, que releu depois da trava, e não da defesa do banco, que não diz qual foi: só ela traz
 * `detalhes`.
 */
const recusaDoService = (resposta: Response, detalhes: object): void => {
  expect(erroDe(resposta).detalhes).toEqual(detalhes);
};

const CONCILIADA = { estornos: 0, ativas: 1 };
const ESTORNADA_E_CONCILIADA = { estornos: 1, ativas: 1 };

describe('39: conciliar × conciliar', () => {
  it('a mesma movimentação com linhas diferentes, em fila: 409, e a segunda não grava nada', async () => {
    const [uma = '', outra = ''] = await linhas(cena, -5_000n, -5_000n);
    const mov = await avulsa(cena, -5_000n);
    const respostas = await emOrdem(
      travaDaConta(cena.contaId),
      async () => conciliar(cena, { linhas: [uma], movs: [mov] }),
      async () => conciliar(cena, { linhas: [outra], movs: [mov] }),
    );
    recusaDoService(respostas[1], { movimentacaoIds: [mov] });
    expect(respostas.map(resumo)).toEqual(['201', '409 movimentacao_ja_conciliada']);
    expect(await ativasNa(cena.empresa)).toBe(1);
    expect(await auditoriasDaConciliacao(cena.empresa)).toHaveLength(1);
    expect(await situacaoDas([mov])).toEqual([CONCILIADA]);
  });

  it('listas cruzadas, em ordem inversa, soltas: vence a do meio ou vencem as duas das pontas', async () => {
    let auditorias = 0;
    for (let rodada = 0; rodada < RODADAS; rodada += 1) {
      if (await trocarDeCena(rodada)) auditorias = 0;
      const [l1 = '', l2 = ''] = await linhas(cena, -700n, -800n);
      const [m1 = '', m2 = ''] = await avulsas(cena, -700n, -800n);
      const pedidos: Lados[] = [
        { linhas: [l1], movs: [m1] },
        { linhas: [l2, l1], movs: [m1, m2] },
        { linhas: [l2], movs: [m2] },
        { linhas: [l1, l2], movs: [m2, m1] },
      ];
      const respostas = await soltas(
        rodada,
        pedidos.map((lados) => async () => conciliar(cena, lados)),
      );
      const venceram = respostas.flatMap((resposta, i) => (resposta === '201' ? [i] : []));
      expect(['0,2', '1', '3'], JSON.stringify(respostas)).toContain(venceram.join());
      expect(new Set(respostas.filter((resposta) => resposta !== '201'))).toEqual(
        new Set(['409 linha_ja_conciliada']),
      );
      auditorias += venceram.length;
      expect(await ativasNa(cena.empresa)).toBe(auditorias);
      expect(await auditoriasDaConciliacao(cena.empresa)).toHaveLength(auditorias);
      expect(await situacaoDas([m1, m2])).toEqual([CONCILIADA, CONCILIADA]);
    }
  });
});

describe('40: conciliar × estornar', () => {
  it('a baixa, conciliar antes: o estorno que esperou diz qual conciliação o impede', async () => {
    const id = await pagamento(cena, 4_000n);
    const doExtrato = await linhas(cena, -4_000n);
    const [conciliou, estornou] = await emOrdem(
      travaDaConta(cena.contaId),
      async () => conciliar(cena, { linhas: doExtrato, movs: [id] }),
      async () => pedirEstorno(cena, { id }),
    );
    const { id: conciliacaoId, contaId } = conciliadaDe(conciliou);
    expect(resumo(estornou)).toBe('422 movimentacao_conciliada');
    recusaDoService(estornou, { movimentacaoId: id, contaId, conciliacaoId });
    expect(await situacaoDas([id])).toEqual([CONCILIADA]);
  });

  it.each([
    ['baixa', async (): Promise<string> => pagamento(cena, 4_000n)],
    ['tarifa', async (): Promise<string> => avulsa(cena, -4_000n)],
  ])('a mesma %s, solta: a recusada não deixa estorno', async (_caso, nova) => {
    for (let rodada = 0; rodada < RODADAS; rodada += 1) {
      const id = await nova();
      const doExtrato = await linhas(cena, -4_000n);
      const [conciliou, estornou] = await soltas(rodada, [
        async () => conciliar(cena, { linhas: doExtrato, movs: [id] }),
        async () => pedirEstorno(cena, { id }),
      ]);
      expect(conciliou).toBe('201');
      expect(['201', '422 movimentacao_conciliada']).toContain(estornou);
      expect(await situacaoDas([id])).toEqual([estornou === '201' ? ESTORNADA_E_CONCILIADA : CONCILIADA]);
    }
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });

  it('transferências A→B e B→A estornadas, e cada perna conciliada na conta dela, tudo solto', async () => {
    for (let rodada = 0; rodada < RODADAS; rodada += 1) {
      await trocarDeCena(rodada);
      const { contaId: a, outraContaId: b } = cena;
      const inversa = { ...cena, contaId: b, outraContaId: a };
      const ida = await transferirOk(cena, { valor: '30.00' });
      const volta = await transferirOk(inversa, { valor: '20.00' });
      const [saiuDeA = '', entrouEmA = ''] = await noExtrato(
        cena,
        [{ centavos: -3_000n }, { centavos: 2_000n }],
        a,
      );
      const [entrouEmB = '', saiuDeB = ''] = await noExtrato(
        cena,
        [{ centavos: 3_000n }, { centavos: -2_000n }],
        b,
      );
      const na = (contaId: string, linha: string, mov: string): Acao => {
        return async () => conciliar(cena, { contaId, linhas: [linha], movs: [mov] });
      };
      const respostas = await soltas(rodada, [
        na(b, entrouEmB, ida.entrada.id),
        async () => pedirEstorno(cena, { id: ida.saida.id }),
        na(a, entrouEmA, volta.entrada.id),
        async () => pedirEstorno(cena, { id: volta.saida.id }),
        na(a, saiuDeA, ida.saida.id),
        na(b, saiuDeB, volta.saida.id),
      ]);
      const [, estornoDaIda, , estornoDaVolta] = respostas;
      expect(respostas.filter((_, i) => i !== 1 && i !== 3)).toEqual(['201', '201', '201', '201']);
      for (const [estorno, { saida, entrada }] of [
        [estornoDaIda, ida],
        [estornoDaVolta, volta],
      ] as const) {
        expect(['201', '422 movimentacao_conciliada']).toContain(estorno);
        const esperada = estorno === '201' ? ESTORNADA_E_CONCILIADA : CONCILIADA;
        expect(await situacaoDas([saida.id, entrada.id])).toEqual([esperada, esperada]);
      }
      expect(await incoerenciasNa(cena.empresa)).toEqual([]);
    }
  }, 60_000);

  it.each([
    { ordem: 'conciliar antes', segunda: '422 movimentacao_conciliada', fica: CONCILIADA },
    { ordem: 'estornar antes', segunda: '201', fica: ESTORNADA_E_CONCILIADA },
  ])('transferência, parando em cada conta: $ordem', async ({ ordem, segunda, fica }) => {
    for (const parada of [cena.contaId, cena.outraContaId]) {
      const { saida, entrada } = await transferirOk(cena, { valor: '30.00' });
      const alvo =
        parada === cena.contaId
          ? { mov: saida.id, centavos: -3_000n }
          : { mov: entrada.id, centavos: 3_000n };
      const doExtrato = await noExtrato(cena, [{ centavos: alvo.centavos }], parada);
      const concilia = async (): Promise<Response> =>
        conciliar(cena, { contaId: parada, linhas: doExtrato, movs: [alvo.mov] });
      // Pela perna da outra conta: a recusa vem da que o pedido não cita.
      const estorna = async (): Promise<Response> =>
        pedirEstorno(cena, { id: alvo.mov === saida.id ? entrada.id : saida.id });
      const acoes =
        ordem === 'conciliar antes' ? ([concilia, estorna] as const) : ([estorna, concilia] as const);
      const respostas = await emOrdem(travaDaConta(parada), ...acoes);
      expect(respostas.map(resumo)).toEqual(['201', segunda]);
      if (ordem === 'conciliar antes') {
        const { id: conciliacaoId } = conciliadaDe(respostas[0]);
        recusaDoService(respostas[1], { movimentacaoId: alvo.mov, contaId: parada, conciliacaoId });
      }
      const outra = alvo.mov === saida.id ? entrada.id : saida.id;
      expect(await situacaoDas([alvo.mov, outra])).toEqual([fica, { ...fica, ativas: 0 }]);
    }
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });
});

it('41: conciliar × desfazer a importação de três linhas, solto: um vence, e o outro não grava', async () => {
  let ativas = 0;
  for (let rodada = 0; rodada < RODADAS; rodada += 1) {
    const doExtrato = await linhas(cena, -900n, -100n, -200n);
    const [, linha = ''] = doExtrato;
    const mov = await avulsa(cena, -100n);
    const respostas = await soltas(rodada, [
      async () => conciliar(cena, { linhas: [linha], movs: [mov] }),
      async () => desfazerImportacao(cena, linha),
    ]);
    const conciliou = respostas[0] === '201';
    expect(respostas).toEqual(
      conciliou ? ['201', '422 importacao_com_conciliacao'] : ['422 extrato_linha_anulada', '200'],
    );
    ativas += conciliou ? 1 : 0;
    expect(await ativasNa(cena.empresa)).toBe(ativas);
    const { rows } = await dono.query(
      'select count(anulada_em)::int as anuladas from extrato_linhas where id = any($1)',
      [doExtrato],
    );
    expect(rows).toEqual([{ anuladas: conciliou ? 0 : 3 }]);
  }
});

describe('a mesma chave', () => {
  it('cinco pedidos soltos: uma conciliação e uma auditoria; quem não espera a resposta recebe 409', async () => {
    let feitas = 0;
    for (let rodada = 0; rodada < RODADAS; rodada += 1) {
      feitas = (await trocarDeCena(rodada)) ? 1 : feitas + 1;
      const lados = { linhas: await linhas(cena, -600n), movs: [await avulsa(cena, -600n)] };
      const chave = novaChave('conciliacao');
      const pedir: Acao = async () => conciliar(cena, lados, { chave });
      const respostas = await Promise.all(Array.from({ length: 5 }, pedir));
      const criadas = respostas.filter(({ status }) => status === 201).map(conciliadaDe);
      expect(new Set(criadas.map(({ id }) => id)).size).toBe(1);
      expect(
        new Set(respostas.map(resumo).filter((r) => r !== '201' && r !== '409 requisicao_em_andamento')),
      ).toEqual(new Set());
      expect(conciliadaDe(await pedir())).toEqual(criadas[0]);
      expect(await ativasNa(cena.empresa)).toBe(feitas);
      expect(await auditoriasDaConciliacao(cena.empresa)).toHaveLength(feitas);
    }
  });

  it('com a primeira em curso, quatro recebem 409 sem esperar', async () => {
    const lados = { linhas: await linhas(cena, -600n), movs: [await avulsa(cena, -600n)] };
    const chave = novaChave('conciliacao');
    const pedir: Acao = async () => conciliar(cena, lados, { chave });
    const primeira = await comPausa([travaDaConta(cena.contaId)], async ({ pid, soltar }) => {
      const emCurso = pedir();
      await quemEspera(pid);
      const outras = await Promise.all(Array.from({ length: 4 }, pedir));
      expect(outras.map(resumo)).toEqual(Array<string>(4).fill('409 requisicao_em_andamento'));
      await soltar();
      return emCurso;
    });
    expect(conciliadaDe(await pedir())).toEqual(conciliadaDe(primeira));
    expect(await ativasNa(cena.empresa)).toBe(1);
  });
});

it('D102: a conta inativada enquanto o pedido espera: 422 conta_inativa, sem gravar', async () => {
  const lados = { linhas: await linhas(cena, -600n), movs: [await avulsa(cena, -600n)] };
  const inativar = ['update contas_financeiras set ativo = false where id = $1', [cena.contaId]] as const;
  const { conciliacao } = await retratoDa(cena);
  const resposta = await comPausa([[inativar[0], [...inativar[1]]]], async ({ pid, soltar }) => {
    const pedido = conciliar(cena, lados);
    await quemEspera(pid);
    await soltar();
    return pedido;
  });
  expect(resumo(resposta)).toBe('422 conta_inativa');
  expect((await retratoDa(cena)).conciliacao).toEqual(conciliacao);
});

describe('acesso perdido durante a espera', () => {
  it.each(perdasDeAcesso('conciliacao.operar'))(
    '%s → 403, e nada gravado',
    async (_caso, perda, esperado) => {
      const doExtrato = await linhas(cena, -5_000n);
      const movs = [await avulsa(cena, -5_000n)];
      const antes = await retratoDa(cena);
      const resposta = await comPausa([travaDaConta(cena.contaId)], async ({ pid, soltar }) => {
        const pedido = conciliar(cena, { linhas: doExtrato, movs });
        await quemEspera(pid);
        await perda(cena.empresa);
        await soltar();
        return pedido;
      });
      expect(resumo(resposta)).toBe(esperado);
      expect(await ativasNa(cena.empresa)).toBe(0);
      expect(await retratoDa(cena)).toEqual(antes);
    },
  );
});
