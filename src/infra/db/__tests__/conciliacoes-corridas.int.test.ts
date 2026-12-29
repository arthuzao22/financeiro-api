// S7.2b · migration 09b conciliacoes: duas transações reais na mesma conta, sem o service travar nada. A segunda
// espera a trava da primeira (conferido em pg_locks, sem pausa fixa) e decide com o que ficou gravado.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, emCorridaComoApp, encerrarPools, type LadoDaCorrida } from './cenario-de-cadastros.js';
import { desfazendo, type Escrita, sessaoDe, statusDe } from './cenario-de-extratos.js';
import {
  conciliando,
  conciliar,
  criarEmpresaDeConciliacoes,
  desfazendoConciliacao,
  type EmpresaDeConciliacoes,
  estornando,
  importarValores,
  type Lados,
  linhaDe,
  movimentacaoDe,
  situacaoDe,
} from './cenario-de-conciliacoes.js';
import { recusaCom } from './cenario-do-livro.js';

const VALOR = '-12.90';

let e: EmpresaDeConciliacoes;
let importacaoId: string;
let movimentacaoId: string;
let lados: Required<Lados>;

beforeEach(async () => {
  e = await criarEmpresaDeConciliacoes();
  const importada = await importarValores(e, [VALOR]);
  ({ importacaoId } = importada);
  movimentacaoId = await movimentacaoDe(e, VALOR);
  lados = { linhas: importada.linhas, movimentacoes: [movimentacaoId] };
});
afterAll(async () => {
  await encerrarPools();
});

/** O primeiro escreve e segura; o segundo espera; devolve o erro do segundo (ou null). */
async function disputar(primeiro: Escrita, segundo: Escrita): Promise<unknown> {
  const lado = (executar: Escrita): LadoDaCorrida => ({ contexto: sessaoDe(e), executar });
  return emCorridaComoApp(lado(primeiro), lado(segundo));
}

async function ativas(): Promise<number> {
  const { rows } = await dono.query<{ n: number }>(
    `select count(*)::int as n from conciliacoes where organizacao_id = $1 and status = 'ativa'`,
    [e.organizacaoId],
  );
  return rows[0]?.n ?? -1;
}

async function estornos(): Promise<number> {
  const { rows } = await dono.query<{ n: number }>(
    `select count(*)::int as n from movimentacoes where estorno_de_id = $1`,
    [movimentacaoId],
  );
  return rows[0]?.n ?? -1;
}

describe('conciliar × estornar', () => {
  it('conciliar antes: o estorno espera e é recusado', async () => {
    const erro = await disputar(conciliando(e, lados), estornando(e, movimentacaoId, VALOR));
    expect(erro).toMatchObject(recusaCom('42501', 'movimentação conciliada não se estorna'));
    expect([await ativas(), await estornos()]).toEqual([1, 0]);
  });

  it('estornar antes: a conciliação da original espera e passa (D83 k)', async () => {
    const erro = await disputar(estornando(e, movimentacaoId, VALOR), conciliando(e, lados));
    expect(erro).toBeNull();
    expect([await ativas(), await estornos()]).toEqual([1, 1]);
  });

  it('desconciliar antes: o estorno espera e passa', async () => {
    const id = await conciliar(e, lados);
    const erro = await disputar(desfazendoConciliacao(e, id), estornando(e, movimentacaoId, VALOR));
    expect(erro).toBeNull();
    expect([await ativas(), await estornos()]).toEqual([0, 1]);
  });
});

describe('conciliar × desfazer a importação', () => {
  it('conciliar antes: o desfazer espera e é recusado', async () => {
    const erro = await disputar(conciliando(e, lados), desfazendo(e, importacaoId));
    expect(erro).toMatchObject(recusaCom('42501', 'linha conciliada não se anula'));
    expect(await statusDe(importacaoId)).toBe('confirmada');
  });

  it('desfazer antes: a conciliação espera e é recusada', async () => {
    const erro = await disputar(desfazendo(e, importacaoId), conciliando(e, lados));
    expect(erro).toMatchObject(recusaCom('42501', 'linha de extrato anulada não se concilia'));
    expect(await ativas()).toBe(0);
  });
});

describe('conciliar × conciliar', () => {
  it('a mesma linha: a segunda espera e é recusada pelo único, sem impasse', async () => {
    const outra = { ...lados, movimentacoes: [await movimentacaoDe(e, VALOR)] };
    const erro = await disputar(conciliando(e, lados), conciliando(e, outra));
    expect(erro).toMatchObject({ code: '23505', constraint: 'conciliacao_itens_linha_uk' });
    expect(await ativas()).toBe(1);
  });

  it('a mesma movimentação: idem', async () => {
    const outra = { ...lados, linhas: [await linhaDe(e, VALOR)] };
    const erro = await disputar(conciliando(e, lados), conciliando(e, outra));
    expect(erro).toMatchObject({ code: '23505', constraint: 'conciliacao_itens_movimentacao_uk' });
    expect(await ativas()).toBe(1);
  });

  it('desfazer duas vezes: a segunda é recusada', async () => {
    const id = await conciliar(e, lados);
    const erro = await disputar(desfazendoConciliacao(e, id), desfazendoConciliacao(e, id));
    expect(erro).toMatchObject(recusaCom('42501', 'a conciliação já foi desfeita'));
    expect(await situacaoDe(id)).toEqual({ status: 'desfeita', itens: 2, ativos: 0 });
  });
});
