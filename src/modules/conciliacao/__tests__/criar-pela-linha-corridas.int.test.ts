// S7.7b (QA) · POST /extratos/:linhaId/criar-movimentacao contra quem muda a mesma linha ou a mesma conta:
// desfazer a importação, conciliar, desfazer a conciliação, inativar a conta, a tarifa manual e ele mesmo. As
// esperas são por trava. Nenhuma corrida pode dar 5xx (impasse), duplicar dinheiro ou deixar movimentação sem
// conciliação. Valores em centavos.
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { auditoriasNa, lancar } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { centavosEm, incoerenciasNa } from '../../baixas/__tests__/apoio-do-estorno.js';
import { vencerReserva } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { type Comando, comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  ativasNa,
  auditoriasDaConciliacao,
  avulsa,
  conciliar,
  conciliarOk,
  desfazerConciliacao,
  desfazerImportacao,
  linhas,
  resumo,
  retratoDa,
} from './apoio-da-conciliacao.js';
import { criarOk, criarPelaLinha, livroNa } from './apoio-da-criacao.js';
import { type Cena, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';

const app = novaApp();
const SALDO = 10_000_000n;
const TARIFA = -1_290n;
const RODADAS = 6;
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const uma = async (): Promise<string> => (await linhas(cena, TARIFA))[0] ?? '';
const criarNa = (linha: string) => async (): Promise<Response> => criarPelaLinha(cena, linha);
const tarifaManual = async (): Promise<Response> => lancar(cena, { valor: '12.90' });

interface NoBanco {
  readonly criadas: number;
  readonly manuais: number;
  readonly ativas: number;
}

/** O livro, as conciliações, as auditorias e o saldo contam a mesma história. */
async function confere({ criadas, manuais, ativas }: NoBanco): Promise<void> {
  const { empresa, contaId } = cena;
  const origens = (await livroNa(empresa)).map(({ origem }) => origem).sort();
  const esperadas = [...Array<string>(criadas).fill('conciliacao'), ...Array<string>(manuais).fill('manual')];
  expect(origens).toEqual(esperadas);
  expect(await ativasNa(empresa)).toBe(ativas);
  expect(await auditoriasNa(empresa)).toHaveLength(criadas + manuais);
  expect(await auditoriasDaConciliacao(empresa)).toHaveLength(ativas);
  expect(await centavosEm(contaId)).toBe(SALDO + TARIFA * BigInt(criadas + manuais));
  expect(await incoerenciasNa(empresa)).toEqual([]);
}

/** Os detalhes só vêm do service, que releu a linha; a defesa do banco não diz qual foi. */
const recusouRelendo = (resposta: Response, linhaId: string): void => {
  expect(erroDe(resposta).detalhes).toEqual({ linhaIds: [linhaId] });
};

describe('contra desfazer a importação', () => {
  it('desfazer antes: a linha relida está anulada, 422 e nada gravado', async () => {
    const linha = await uma();
    const respostas = await emOrdem(
      travaDaConta(cena.contaId),
      async () => desfazerImportacao(cena, linha),
      criarNa(linha),
    );
    expect(respostas.map(resumo)).toEqual(['200', '422 extrato_linha_anulada']);
    recusouRelendo(respostas[1], linha);
    await confere({ criadas: 0, manuais: 0, ativas: 0 });
  });

  it('criar antes: a importação fica, com a linha conciliada', async () => {
    const linha = await uma();
    const respostas = await emOrdem(travaDaConta(cena.contaId), criarNa(linha), async () =>
      desfazerImportacao(cena, linha),
    );
    expect(respostas.map(resumo)).toEqual(['201', '422 importacao_com_conciliacao']);
    await confere({ criadas: 1, manuais: 0, ativas: 1 });
  });
});

describe('contra POST /conciliacao da mesma linha', () => {
  it('conciliar antes: 409, e só a tarifa manual fica no livro', async () => {
    const linha = await uma();
    const movs = [await avulsa(cena, TARIFA)];
    const respostas = await emOrdem(
      travaDaConta(cena.contaId),
      async () => conciliar(cena, { linhas: [linha], movs }),
      criarNa(linha),
    );
    expect(respostas.map(resumo)).toEqual(['201', '409 linha_ja_conciliada']);
    recusouRelendo(respostas[1], linha);
    await confere({ criadas: 0, manuais: 1, ativas: 1 });
  });

  it('criar antes: conciliar é que recebe 409', async () => {
    const linha = await uma();
    const movs = [await avulsa(cena, TARIFA)];
    const respostas = await emOrdem(travaDaConta(cena.contaId), criarNa(linha), async () =>
      conciliar(cena, { linhas: [linha], movs }),
    );
    expect(respostas.map(resumo)).toEqual(['201', '409 linha_ja_conciliada']);
    recusouRelendo(respostas[1], linha);
    await confere({ criadas: 1, manuais: 1, ativas: 1 });
  });
});

it('RN-19: a criada pela linha é solta da outra durante a espera: 409 linha_ja_lancada', async () => {
  const [linha = '', outra = ''] = await linhas(cena, TARIFA, TARIFA);
  const { movimentacao, conciliacao } = await criarOk(cena, linha);
  await desfazerConciliacao(cena, conciliacao.id);
  const daOutra = await conciliarOk(cena, { linhas: [outra], movs: [movimentacao.id] });
  // Até aqui a linha está livre: a movimentação dela é da outra.
  const antes = await livroNa(cena.empresa);
  const desfazendo: Comando[] = [
    [`select set_config('app.usuario_id', $1, true)`, [cena.usuarioId]],
    [
      `update conciliacoes set status = 'desfeita', desfeita_por = $2, versao = versao + 1,
              justificativa_desfazer = 'Linha do outro pagamento' where id = $1`,
      [daOutra.id, cena.usuarioId],
    ],
  ];
  const resposta = await comPausa(desfazendo, async ({ pid, soltar }) => {
    const pedido = criarPelaLinha(cena, linha);
    await quemEspera(pid);
    await soltar();
    return pedido;
  });
  expect(resumo(resposta)).toBe('409 linha_ja_lancada');
  expect(erroDe(resposta).detalhes).toEqual({ linhaId: linha, movimentacaoId: movimentacao.id });
  expect(await livroNa(cena.empresa)).toEqual(antes);
  expect(await centavosEm(cena.contaId)).toBe(SALDO + TARIFA);
});

it('D102: a conta inativada durante a espera: 422 conta_inativa, e nada gravado', async () => {
  const linha = await uma();
  const { contaId } = cena;
  const { conciliacao } = await retratoDa(cena);
  const inativar = 'update contas_financeiras set ativo = false where id = $1';
  const resposta = await comPausa([[inativar, [contaId]]], async ({ pid, soltar }) => {
    const pedido = criarPelaLinha(cena, linha);
    await quemEspera(pid);
    await soltar();
    return pedido;
  });
  expect(resumo(resposta)).toBe('422 conta_inativa');
  expect(erroDe(resposta).detalhes).toEqual({ contaId });
  expect((await retratoDa(cena)).conciliacao).toEqual(conciliacao);
  await confere({ criadas: 0, manuais: 0, ativas: 0 });
});

describe('contra a tarifa manual na mesma conta e categoria', () => {
  it.each(['criar antes', 'manual antes'])('em fila, %s: as duas passam', async (ordem) => {
    const criar = criarNa(await uma());
    const acoes =
      ordem === 'criar antes' ? ([criar, tarifaManual] as const) : ([tarifaManual, criar] as const);
    const respostas = await emOrdem(travaDaConta(cena.contaId), ...acoes);
    expect(respostas.map(resumo)).toEqual(['201', '201']);
    await confere({ criadas: 1, manuais: 1, ativas: 1 });
  });

  it('soltas, duas de cada por rodada: todas passam, sem impasse', async () => {
    for (let rodada = 1; rodada <= RODADAS; rodada += 1) {
      const [a = '', b = ''] = await linhas(cena, TARIFA, TARIFA);
      const respostas = await Promise.all([criarNa(a)(), tarifaManual(), criarNa(b)(), tarifaManual()]);
      expect(respostas.map(resumo)).toEqual(Array<string>(4).fill('201'));
      await confere({ criadas: 2 * rodada, manuais: 2 * rodada, ativas: 2 * rodada });
    }
  });
});

describe('27: a mesma linha', () => {
  it('cinco pedidos soltos com chaves diferentes: um 201 e quatro 409', async () => {
    for (let rodada = 1; rodada <= RODADAS - 1; rodada += 1) {
      const linha = await uma();
      const respostas = await Promise.all(Array.from({ length: 5 }, criarNa(linha)));
      expect(respostas.map(resumo).sort()).toEqual([
        '201',
        ...Array<string>(4).fill('409 linha_ja_conciliada'),
      ]);
      await confere({ criadas: rodada, manuais: 0, ativas: rodada });
    }
  });

  it('a mesma chave com a reserva vencida no meio: a segunda relê a linha e recebe 409', async () => {
    const linha = await uma();
    const chave = novaChave('pela-linha');
    const pedir = async (): Promise<Response> => criarPelaLinha(cena, linha, { chave });
    const respostas = await comPausa([travaDaConta(cena.contaId)], async ({ pid, soltar }) => {
      const primeira = pedir();
      const daPrimeira = await quemEspera(pid);
      await vencerReserva(chave);
      const segunda = pedir();
      await quemEspera(daPrimeira);
      await soltar();
      return Promise.all([primeira, segunda]);
    });
    expect(respostas.map(resumo)).toEqual(['201', '409 linha_ja_conciliada']);
    await confere({ criadas: 1, manuais: 0, ativas: 1 });
  });
});

it('criar, conciliar e desfazer a importação da mesma linha, soltos: um vence, e o livro fecha', async () => {
  const placar = { criadas: 0, manuais: 0, ativas: 0 };
  for (let rodada = 0; rodada < RODADAS; rodada += 1) {
    const linha = await uma();
    const movs = [await avulsa(cena, TARIFA)];
    const acoes = [
      criarNa(linha),
      async () => conciliar(cena, { linhas: [linha], movs }),
      async () => desfazerImportacao(cena, linha),
    ];
    const giro = rodada % acoes.length;
    const giradas = [...acoes.slice(giro), ...acoes.slice(0, giro)];
    const respostas = (await Promise.all(giradas.map(async (acao) => acao()))).map(resumo);
    const venceu = respostas.findIndex((resposta) => resposta.startsWith('20'));
    const qual = (venceu + giro) % acoes.length;
    expect(
      respostas.filter((resposta) => resposta.startsWith('20')),
      respostas.join(),
    ).toHaveLength(1);
    expect(respostas.filter((resposta) => /^(409|422) /.test(resposta))).toHaveLength(2);
    placar.manuais += 1;
    placar.criadas += qual === 0 ? 1 : 0;
    placar.ativas += qual === 2 ? 0 : 1;
    await confere(placar);
  }
});
