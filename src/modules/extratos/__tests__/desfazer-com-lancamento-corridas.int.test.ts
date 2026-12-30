// S7.8a (QA) · desfazer a importação contra quem muda o lançamento nascido dela: estornar, conciliar
// e desfazer a conciliação (cenários 31 a 33). A trava da conta decide a ordem, sem espera fixa. Nunca
// pode sobrar lançamento solto com a linha dele anulada. Valores em centavos.
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { centavosEm, incoerenciasNa, pedirEstorno } from '../../baixas/__tests__/apoio-do-estorno.js';
import {
  ativasNa,
  conciliar,
  conciliarOk,
  desfazerImportacao,
  pedirDesfazer,
  resumo,
} from '../../conciliacao/__tests__/apoio-da-conciliacao.js';
import { criarOk } from '../../conciliacao/__tests__/apoio-da-criacao.js';
import { type Cena, novaCenaDeConciliacao } from '../../conciliacao/__tests__/apoio-das-sugestoes.js';
import { comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  desfazendoNaPausa,
  desfeitaOk,
  presaPor,
  SALDO,
  soltaDe,
  TARIFA,
  umaLinha,
} from './apoio-do-lancamento-solto.js';

const app = novaApp();
const RODADAS = 6;
const COM_LANCAMENTO = '422 importacao_com_lancamento';
const COM_CONCILIACAO = '422 importacao_com_conciliacao';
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
  (linha: string): Acao =>
  async () =>
    desfazerImportacao(cena, linha);
const soltar =
  (conciliacaoId: string): Acao =>
  async () =>
    pedirDesfazer(cena, conciliacaoId);
const estornar =
  (id: string): Acao =>
  async () =>
    pedirEstorno(cena, { id });
const ligar =
  (linha: string, id: string): Acao =>
  async () =>
    conciliar(cena, { linhas: [linha], movs: [id] });
const emFila = async (primeira: Acao, segunda: Acao): Promise<[Response, Response]> =>
  emOrdem(travaDaConta(cena.contaId), primeira, segunda);

/** Nascidos do extrato, vivos e livres, que estiveram com linha hoje anulada. */
async function orfaos(): Promise<number> {
  const { rows } = await dono.query<{ quantos: number }>(
    `select count(distinct m.id)::int as quantos
       from movimentacoes m
       join conciliacao_itens i on i.movimentacao_id = m.id
       join conciliacao_itens l on l.conciliacao_id = i.conciliacao_id
       join extrato_linhas e on e.id = l.extrato_linha_id
      where m.organizacao_id = $1 and m.origem = 'conciliacao' and e.anulada_em is not null
        and not exists (select 1 from movimentacoes x where x.estorno_de_id = m.id)
        and not exists (select 1 from conciliacao_itens a where a.movimentacao_id = m.id and a.ativo)`,
    [cena.empresa],
  );
  return rows[0]?.quantos ?? -1;
}

async function fecha(saldo: bigint): Promise<void> {
  expect(await orfaos()).toBe(0);
  expect(await centavosEm(cena.contaId)).toBe(saldo);
  expect(await incoerenciasNa(cena.empresa)).toEqual([]);
}

describe('33: estornar o lançamento solto', () => {
  it('estorno antes: quem esperou relê o livro, e a importação se desfaz', async () => {
    const linha = await umaLinha(cena);
    const id = await soltaDe(cena, linha);
    const respostas = await emFila(estornar(id), desfazer(linha));
    expect(respostas.map(resumo)).toEqual(['201', '200']);
    await fecha(SALDO);
  });

  it('desfazer antes: recusada, e o estorno passa; depois, ela se desfaz', async () => {
    const linha = await umaLinha(cena);
    const id = await soltaDe(cena, linha);
    const [recusada, estornada] = await emFila(desfazer(linha), estornar(id));
    expect([resumo(recusada), resumo(estornada)]).toEqual([COM_LANCAMENTO, '201']);
    expect(erroDe(recusada).detalhes).toEqual({ quantidade: 1, movimentacaoIds: [id] });
    await fecha(SALDO);
    await desfeitaOk(cena, linha);
  });

  it('soltos: o estorno sempre passa, sem impasse', async () => {
    for (let rodada = 0; rodada < RODADAS; rodada += 1) {
      const linha = await umaLinha(cena);
      const id = await soltaDe(cena, linha);
      const [estorno, desfeita] = await Promise.all([estornar(id)(), desfazer(linha)()]);
      expect(resumo(estorno)).toBe('201');
      expect(['200', COM_LANCAMENTO]).toContain(resumo(desfeita));
      await fecha(SALDO);
    }
  });
});

describe('32: conciliar o lançamento solto', () => {
  it('conciliar antes, com a mesma linha: a recusa é a da conciliação', async () => {
    const linha = await umaLinha(cena);
    const id = await soltaDe(cena, linha);
    const respostas = await emFila(ligar(linha, id), desfazer(linha));
    expect(respostas.map(resumo)).toEqual(['201', COM_CONCILIACAO]);
    await fecha(SALDO + TARIFA);
  });

  it('desfazer antes: a recusa é a do lançamento, e conciliar passa', async () => {
    const linha = await umaLinha(cena);
    const id = await soltaDe(cena, linha);
    const respostas = await emFila(desfazer(linha), ligar(linha, id));
    expect(respostas.map(resumo)).toEqual([COM_LANCAMENTO, '201']);
    expect(await ativasNa(cena.empresa)).toBe(1);
    await fecha(SALDO + TARIFA);
  });

  it.each([
    ['conciliar', ['201', '200']],
    ['desfazer', [COM_LANCAMENTO, '201']],
  ])('com linha de outra importação, %s antes', async (antes, esperadas) => {
    const [linha, outra] = [await umaLinha(cena), await umaLinha(cena)];
    const id = await soltaDe(cena, linha);
    const [ligando, desfazendo] = [ligar(outra, id), desfazer(linha)];
    const respostas =
      antes === 'conciliar' ? await emFila(ligando, desfazendo) : await emFila(desfazendo, ligando);
    expect(respostas.map(resumo)).toEqual(esperadas);
    await fecha(SALDO + TARIFA);
  });

  it('soltos: conciliar sempre passa, e a importação nunca se desfaz', async () => {
    for (let rodada = 1; rodada <= RODADAS; rodada += 1) {
      const linha = await umaLinha(cena);
      const id = await soltaDe(cena, linha);
      const [conciliada, recusada] = await Promise.all([ligar(linha, id)(), desfazer(linha)()]);
      expect(resumo(conciliada)).toBe('201');
      expect([COM_LANCAMENTO, COM_CONCILIACAO]).toContain(resumo(recusada));
      expect(await ativasNa(cena.empresa)).toBe(rodada);
      await fecha(SALDO + TARIFA * BigInt(rodada));
    }
  });
});

describe('31: desfazer a conciliação', () => {
  it('conciliação antes: a importação esbarra no lançamento que ficou solto', async () => {
    const linha = await umaLinha(cena);
    const { movimentacao, conciliacao } = await criarOk(cena, linha);
    const respostas = await emFila(soltar(conciliacao.id), desfazer(linha));
    expect(respostas.map(resumo)).toEqual(['200', COM_LANCAMENTO]);
    await fecha(SALDO + TARIFA);
    await presaPor(cena, linha, [movimentacao.id]);
  });

  // A rota não volta atrás depois de pegar a conta: só a pausa por SQL faz o rollback.
  it('conciliação antes, com rollback: quem esperou vê a conciliação ativa', async () => {
    const linha = await umaLinha(cena);
    const { conciliacao } = await criarOk(cena, linha);
    const resposta = await comPausa(desfazendoNaPausa(cena, conciliacao.id), async (pausa) => {
      const pedido = desfazer(linha)();
      await quemEspera(pausa.pid);
      await pausa.soltar('rollback');
      return pedido;
    });
    expect(resumo(resposta)).toBe(COM_CONCILIACAO);
    await fecha(SALDO + TARIFA);
  });

  it('o lançamento solto da linha de outra importação durante a espera também segura esta', async () => {
    const [linha, outra] = [await umaLinha(cena), await umaLinha(cena)];
    const id = await soltaDe(cena, linha);
    const daOutra = await conciliarOk(cena, { linhas: [outra], movs: [id] });
    // Até aqui esta importação está livre: o lançamento é da outra linha.
    const [solta, recusada] = await emFila(soltar(daOutra.id), desfazer(linha));
    expect([solta, recusada].map(resumo)).toEqual(['200', COM_LANCAMENTO]);
    expect(erroDe(recusada).detalhes).toEqual({ quantidade: 1, movimentacaoIds: [id] });
    await fecha(SALDO + TARIFA);
  });

  it('importação antes: recusada pela conciliação; depois de solta, pelo lançamento', async () => {
    const linha = await umaLinha(cena);
    const { movimentacao, conciliacao } = await criarOk(cena, linha);
    const respostas = await emFila(desfazer(linha), soltar(conciliacao.id));
    expect(respostas.map(resumo)).toEqual([COM_CONCILIACAO, '200']);
    await presaPor(cena, linha, [movimentacao.id]);
    await fecha(SALDO + TARIFA);
  });

  it('soltos: a importação sempre falha, e nada fica órfão', async () => {
    for (let rodada = 1; rodada <= RODADAS; rodada += 1) {
      const linha = await umaLinha(cena);
      const { conciliacao } = await criarOk(cena, linha);
      const [recusada, solta] = await Promise.all([desfazer(linha)(), soltar(conciliacao.id)()]);
      expect([COM_LANCAMENTO, COM_CONCILIACAO]).toContain(resumo(recusada));
      expect(resumo(solta)).toBe('200');
      await fecha(SALDO + TARIFA * BigInt(rodada));
    }
  });
});
