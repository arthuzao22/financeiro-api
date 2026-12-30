// S7.8b (QA) · desfazer a conciliação contra quem mexe na mesma conta, pela rota: outro desfazer, conciliar, o
// lote de sugestões, estornar, criar pela linha, desfazer a importação e inativar a conta. Em fila pela trava
// da conta, nas duas ordens, a resposta é exata; soltos, é uma das duas ordens, nunca 5xx (impasse). No fim,
// saldo, livro, itens, auditoria e outbox contam a mesma história, e a conta está livre. Centavos.
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { conciliar as conciliarDireto } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { transferirOk } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { pedirEstorno } from '../../baixas/__tests__/apoio-do-estorno.js';
import { comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import { conciliar, desfazerImportacao, linhas, pedirDesfazer, resumo } from './apoio-da-conciliacao.js';
import { criarOk, criarPelaLinha } from './apoio-da-criacao.js';
import { type Cena, noExtrato, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';
import { aceitar } from './apoio-do-aceite.js';
import { eventosNa, fecha, parConciliado, type ParConciliado, parLivre, SALDO } from './apoio-do-desfazer.js';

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

const desfazer =
  (id: string): Acao =>
  async () =>
    pedirDesfazer(cena, id);
const ligar =
  (linha: string, mov: string): Acao =>
  async () =>
    conciliar(cena, { linhas: [linha], movs: [mov] });

/** O que cada ordem deixa: as respostas (desfazer, rival), as conciliações ativas e o que saiu do saldo. */
interface Fim {
  readonly respostas: readonly [string, string];
  readonly ativas: number;
  /** Quantas vezes o valor do par está no livro. */
  readonly vezes: bigint;
}

interface Corrida {
  readonly alvo: ParConciliado;
  readonly rival: Acao;
}

interface Rival {
  readonly nome: string;
  readonly montar: (centavos: bigint) => Promise<Corrida>;
  /** O desfazer chega antes à conta. */
  readonly antes: Fim;
  readonly depois: Fim;
}

async function criadoPelaLinha(centavos: bigint): Promise<ParConciliado> {
  const [linhaId = ''] = await linhas(cena, centavos);
  const { conciliacao, movimentacao } = await criarOk(cena, linhaId);
  return { id: conciliacao.id, linhaId, movimentacaoId: movimentacao.id };
}

const RIVAIS: readonly Rival[] = [
  {
    nome: 'conciliar a linha com outra movimentação',
    montar: async (centavos) => {
      const alvo = await parConciliado(cena, centavos);
      const { movimentacaoId } = await parLivre(cena, centavos);
      return { alvo, rival: ligar(alvo.linhaId, movimentacaoId) };
    },
    antes: { respostas: ['200', '201'], ativas: 1, vezes: 2n },
    depois: { respostas: ['200', '409 linha_ja_conciliada'], ativas: 0, vezes: 2n },
  },
  {
    nome: 'conciliar a movimentação com outra linha',
    montar: async (centavos) => {
      const alvo = await parConciliado(cena, centavos);
      const [outra = ''] = await linhas(cena, centavos);
      return { alvo, rival: ligar(outra, alvo.movimentacaoId) };
    },
    antes: { respostas: ['200', '201'], ativas: 1, vezes: 1n },
    depois: { respostas: ['200', '409 movimentacao_ja_conciliada'], ativas: 0, vezes: 1n },
  },
  {
    nome: 'estornar a movimentação',
    montar: async (centavos) => {
      const alvo = await parConciliado(cena, centavos);
      return { alvo, rival: async () => pedirEstorno(cena, { id: alvo.movimentacaoId }) };
    },
    antes: { respostas: ['200', '201'], ativas: 0, vezes: 0n },
    depois: { respostas: ['200', '422 movimentacao_conciliada'], ativas: 0, vezes: 1n },
  },
  {
    nome: 'desfazer a importação, com movimentação manual',
    montar: async (centavos) => {
      const alvo = await parConciliado(cena, centavos);
      return { alvo, rival: async () => desfazerImportacao(cena, alvo.linhaId) };
    },
    antes: { respostas: ['200', '200'], ativas: 0, vezes: 1n },
    depois: { respostas: ['200', '422 importacao_com_conciliacao'], ativas: 0, vezes: 1n },
  },
];

/** Leem a linha antes de esperar a conta: enquanto o desfazer não grava, recusam na hora. */
const PELA_LINHA: readonly Rival[] = [
  {
    nome: 'criar pela linha, com movimentação manual',
    montar: async (centavos) => {
      const alvo = await parConciliado(cena, centavos);
      return { alvo, rival: async () => criarPelaLinha(cena, alvo.linhaId) };
    },
    antes: { respostas: ['200', '201'], ativas: 1, vezes: 2n },
    depois: { respostas: ['200', '409 linha_ja_conciliada'], ativas: 0, vezes: 1n },
  },
  {
    nome: 'criar pela linha, com movimentação criada dela',
    montar: async (centavos) => {
      const alvo = await criadoPelaLinha(centavos);
      return { alvo, rival: async () => criarPelaLinha(cena, alvo.linhaId) };
    },
    antes: { respostas: ['200', '409 linha_ja_lancada'], ativas: 0, vezes: 1n },
    depois: { respostas: ['200', '409 linha_ja_conciliada'], ativas: 0, vezes: 1n },
  },
];

/** Um valor por rodada, que nenhuma outra usa. */
const valorDa = (rodada: number): bigint => -1_290n - BigInt(rodada);

describe.each(RIVAIS)('desfazer × $nome', ({ montar, antes, depois }) => {
  it('em fila, nas duas ordens', async () => {
    const primeira = await montar(valorDa(0));
    const naFrente = await emOrdem(travaDaConta(cena.contaId), desfazer(primeira.alvo.id), primeira.rival);
    expect(naFrente.map(resumo)).toEqual(antes.respostas);
    const saldo = SALDO + antes.vezes * valorDa(0);
    await fecha(cena, { saldo, ativas: antes.ativas, desfeitas: [primeira.alvo.id] });

    const segunda = await montar(valorDa(1));
    const [rival, atras] = await emOrdem(
      travaDaConta(cena.contaId),
      segunda.rival,
      desfazer(segunda.alvo.id),
    );
    expect([atras, rival].map(resumo)).toEqual(depois.respostas);
    await fecha(cena, {
      saldo: saldo + depois.vezes * valorDa(1),
      ativas: antes.ativas + depois.ativas,
      desfeitas: [primeira.alvo.id, segunda.alvo.id],
    });
  });
});

describe.each(PELA_LINHA)('desfazer × $nome', ({ montar, antes, depois }) => {
  it('com o desfazer na fila, recusa sem esperar; gravado, responde pelo que ficou', async () => {
    const { alvo, rival } = await montar(valorDa(0));
    const [respondeu, desfez] = await comPausa([travaDaConta(cena.contaId)], async ({ pid, soltar }) => {
      const naFila = desfazer(alvo.id)();
      await quemEspera(pid);
      const recusada = await rival();
      await soltar();
      return [recusada, await naFila];
    });
    expect([desfez, respondeu].map(resumo)).toEqual(depois.respostas);
    const desfeitas = [alvo.id];
    await fecha(cena, { saldo: SALDO + depois.vezes * valorDa(0), ativas: 0, desfeitas });

    expect(resumo(await rival())).toBe(antes.respostas[1]);
    await fecha(cena, { saldo: SALDO + antes.vezes * valorDa(0), ativas: antes.ativas, desfeitas });
  });
});

describe.each([...RIVAIS, ...PELA_LINHA])('desfazer × $nome', ({ montar, antes, depois }) => {
  it('soltos: sempre uma das duas ordens', async () => {
    let saldo = SALDO;
    let ativas = 0;
    const desfeitas: string[] = [];
    for (let rodada = 0; rodada < RODADAS; rodada += 1) {
      const { alvo, rival } = await montar(valorDa(rodada));
      const respostas = await soltas(rodada, [desfazer(alvo.id), rival]);
      const fim = [antes, depois].find((ordem) => ordem.respostas.join() === respostas.join());
      expect(fim, respostas.join()).toBeDefined();
      saldo += (fim?.vezes ?? 0n) * valorDa(rodada);
      ativas += fim?.ativas ?? 0;
      desfeitas.push(alvo.id);
      await fecha(cena, { saldo, ativas, desfeitas });
    }
  });
});

/** Ao mesmo tempo, começando por uma diferente a cada rodada; os resumos, na ordem dada. */
async function soltas(rodada: number, acoes: readonly Acao[]): Promise<string[]> {
  const giro = rodada % acoes.length;
  const giradas = [...acoes.slice(giro), ...acoes.slice(0, giro)];
  const respostas = await Promise.all(giradas.map(async (acao) => acao()));
  const corte = acoes.length - giro;
  return [...respostas.slice(corte), ...respostas.slice(0, corte)].map(resumo);
}

describe('29: desfazer × desfazer', () => {
  const PERDEU = '409 transicao_invalida';

  it('em fila: o segundo relê a conciliação já desfeita, com uma auditoria e um evento', async () => {
    const { id } = await parConciliado(cena, -1_290n);
    const respostas = await emOrdem(travaDaConta(cena.contaId), desfazer(id), desfazer(id));
    expect(respostas.map(resumo)).toEqual(['200', PERDEU]);
    await fecha(cena, { saldo: SALDO - 1_290n, ativas: 0, desfeitas: [id] });
  });

  it('três soltos: um vence, e os outros nunca recebem estado_alterado', async () => {
    const desfeitas: string[] = [];
    let saldo = SALDO;
    for (let rodada = 0; rodada < RODADAS; rodada += 1) {
      const { id } = await parConciliado(cena, valorDa(rodada));
      const respostas = await soltas(rodada, [desfazer(id), desfazer(id), desfazer(id)]);
      expect(respostas.sort()).toEqual(['200', PERDEU, PERDEU]);
      desfeitas.push(id);
      saldo += valorDa(rodada);
      await fecha(cena, { saldo, ativas: 0, desfeitas });
    }
  });

  it('cinco com a mesma chave: um evento; quem não espera a resposta recebe 409', async () => {
    const { id } = await parConciliado(cena, -1_290n);
    const chave = novaChave('desfazer');
    const pedir: Acao = async () => pedirDesfazer(cena, id, { chave });
    const respostas = (await Promise.all(Array.from({ length: 5 }, pedir))).map(resumo);
    expect(respostas).toContain('200');
    expect(respostas.filter((r) => r !== '200' && r !== '409 requisicao_em_andamento')).toEqual([]);
    expect(resumo(await pedir())).toBe('200');
    expect(await eventosNa(cena.empresa)).toEqual([id]);
    await fecha(cena, { saldo: SALDO - 1_290n, ativas: 0, desfeitas: [id] });
  });
});

describe('desfazer × lote de sugestões', () => {
  it.each(['desfazer', 'lote'])('em fila, %s antes: um não atrapalha o outro na conta', async (antes) => {
    const { id } = await parConciliado(cena, -9_000n);
    const pares = [await parLivre(cena, -1_000n), await parLivre(cena, -2_000n)];
    const lote: Acao = async () => aceitar(cena, pares);
    const [primeira, segunda] = antes === 'lote' ? [lote, desfazer(id)] : [desfazer(id), lote];
    const respostas = await emOrdem(travaDaConta(cena.contaId), primeira, segunda);
    expect(respostas.map(resumo).sort()).toEqual(['200', '201']);
    await fecha(cena, { saldo: SALDO - 12_000n, ativas: 2, desfeitas: [id] });
  });

  it('com o par ainda conciliado, o lote inteiro é recusado; desfeito, grava', async () => {
    const { id, linhaId, movimentacaoId } = await parConciliado(cena, -9_000n);
    const pares = [await parLivre(cena, -1_000n), { linhaId, movimentacaoId }];
    expect(resumo(await aceitar(cena, pares))).toBe('422 sugestao_mudou');
    expect(await eventosNa(cena.empresa)).toEqual([]);
    expect(resumo(await desfazer(id)())).toBe('200');
    expect(resumo(await aceitar(cena, pares))).toBe('201');
    await fecha(cena, { saldo: SALDO - 10_000n, ativas: 2, desfeitas: [id] });
  });

  it('soltos, com o par que está sendo desfeito: o lote grava inteiro ou nada', async () => {
    const desfeitas: string[] = [];
    let [saldo, ativas] = [SALDO, 0];
    for (let rodada = 0; rodada < RODADAS; rodada += 1) {
      const centavos = -1_000n * BigInt(rodada + 1);
      const { id, linhaId, movimentacaoId } = await parConciliado(cena, centavos);
      const pares = [await parLivre(cena, centavos - 1n), { linhaId, movimentacaoId }];
      const [desfez, aceitou = ''] = await soltas(rodada, [desfazer(id), async () => aceitar(cena, pares)]);
      expect(desfez).toBe('200');
      expect(['201', '422 sugestao_mudou', '409 linha_ja_conciliada']).toContain(aceitou);
      desfeitas.push(id);
      saldo += 2n * centavos - 1n;
      ativas += aceitou === '201' ? 2 : 0;
      await fecha(cena, { saldo, ativas, desfeitas });
    }
  });
});

it('35, D102: a conta inativada enquanto o desfazer espera não o impede', async () => {
  const { id } = await parConciliado(cena, -1_290n);
  const inativar = 'update contas_financeiras set ativo = false where id = $1';
  const resposta = await comPausa([[inativar, [cena.contaId]]], async ({ pid, soltar }) => {
    const pedido = desfazer(id)();
    await quemEspera(pid);
    await soltar();
    return pedido;
  });
  expect(resumo(resposta)).toBe('200');
  await fecha(cena, { saldo: SALDO - 1_290n, ativas: 0, desfeitas: [id] });
});

it('impasse: a primeira conciliação desfeita não segura a conta de outra', async () => {
  const deB = { ...cena, contaId: cena.outraContaId };
  const [emA, emB] = [await parConciliado(cena, -1_290n), await parConciliado(deB, -1_290n)];
  const daB = await comPausa([travaDaConta(cena.contaId)], async ({ pid, soltar }) => {
    const presa = desfazer(emA.id)();
    await quemEspera(pid);
    const livre = await desfazer(emB.id)();
    await soltar();
    expect(resumo(await presa)).toBe('200');
    return livre;
  });
  expect(resumo(daB)).toBe('200');
  await fecha(cena, { saldo: SALDO - 1_290n, ativas: 0, desfeitas: [emA.id, emB.id] });
});

it('transferências A→B e B→A: soltar as quatro pernas e estornar as duas, tudo solto', async () => {
  const { contaId: a, outraContaId: b } = cena;
  const desfeitas: string[] = [];
  let saldo = SALDO;
  for (let rodada = 0; rodada < 3; rodada += 1) {
    const ida = await transferirOk(cena, { valor: '30.00' });
    const volta = await transferirOk({ ...cena, contaId: b, outraContaId: a }, { valor: '20.00' });
    const pernas = [
      { contaId: a, centavos: -3_000n, mov: ida.saida.id },
      { contaId: b, centavos: 3_000n, mov: ida.entrada.id },
      { contaId: b, centavos: -2_000n, mov: volta.saida.id },
      { contaId: a, centavos: 2_000n, mov: volta.entrada.id },
    ];
    const ids: string[] = [];
    for (const { contaId, centavos, mov } of pernas) {
      const doExtrato = await noExtrato(cena, [{ centavos }], contaId);
      ids.push(await conciliarDireto({ ...cena, contaId }, { linhas: doExtrato, movimentacoes: [mov] }));
    }
    const respostas = await soltas(rodada, [
      async () => pedirEstorno(cena, { id: ida.saida.id }),
      async () => pedirEstorno(cena, { id: volta.saida.id }),
      ...ids.map(desfazer),
    ]);
    const [estornoDaIda = '', estornoDaVolta = '', ...soltura] = respostas;
    expect(soltura).toEqual(['200', '200', '200', '200']);
    for (const estorno of [estornoDaIda, estornoDaVolta]) {
      expect(['201', '422 movimentacao_conciliada']).toContain(estorno);
    }
    saldo += (estornoDaIda === '201' ? 0n : -3_000n) + (estornoDaVolta === '201' ? 0n : 2_000n);
    desfeitas.push(...ids);
    await fecha(cena, { saldo, ativas: 0, desfeitas });
  }
}, 60_000);

it('36: quem perde o acesso na espera não muda nada nem publica evento', async () => {
  const { id } = await parConciliado(cena, -1_290n);
  const negar = `update organizacao_usuarios set permissoes_negadas = '{conciliacao.desfazer}'
                  where organizacao_id = $1`;
  const resposta = await comPausa([travaDaConta(cena.contaId)], async ({ pid, soltar }) => {
    const pedido = desfazer(id)();
    await quemEspera(pid);
    await dono.query(negar, [cena.empresa]);
    await soltar();
    return pedido;
  });
  expect(erroDe(resposta).codigo).toBe('sem_permissao');
  await fecha(cena, { saldo: SALDO - 1_290n, ativas: 1, desfeitas: [] });
});
