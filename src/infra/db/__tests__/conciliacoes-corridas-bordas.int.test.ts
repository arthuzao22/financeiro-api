// S7.2b · migration 09b conciliacoes, corridas que faltavam (QA): transferência com uma perna em cada conta,
// conta inativada, desfazer contra desfazer a importação e contra reconciliar, listas cruzadas e contas
// diferentes. A ordem é forçada pela trava da conta (pg_locks), sem pausa fixa.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, emCorridaComoApp, encerrarPools } from './cenario-de-cadastros.js';
import {
  desfazendo,
  type Escrita,
  extratoDe,
  mudarConta,
  naSessao,
  sessaoDe,
} from './cenario-de-extratos.js';
import {
  conciliando,
  conciliar,
  criarEmpresaDeConciliacoes,
  desfazendoConciliacao,
  type EmpresaDeConciliacoes,
  importarValores,
  type Lados,
  linhaDe,
  movimentacaoDe,
  parConciliado,
  situacaoDe,
} from './cenario-de-conciliacoes.js';
import { estornoDe, gravar, lancar, recusaCom, transferencia } from './cenario-do-livro.js';

let e: EmpresaDeConciliacoes;
beforeEach(async () => {
  e = await criarEmpresaDeConciliacoes();
});
afterAll(async () => {
  await encerrarPools();
});

/** O primeiro escreve e segura; o segundo espera a trava; devolve o erro do segundo (ou null). */
const disputar = async (primeiro: Escrita, segundo: Escrita): Promise<unknown> =>
  emCorridaComoApp(
    { contexto: sessaoDe(e), executar: primeiro },
    { contexto: sessaoDe(e), executar: segundo },
  );

async function contar(consulta: string): Promise<number> {
  const { rows } = await dono.query<{ n: number }>(`select count(*)::int as n from ${consulta}`, [
    e.organizacaoId,
  ]);
  return rows[0]?.n ?? -1;
}
const ativas = async (): Promise<number> =>
  contar(`conciliacoes where organizacao_id = $1 and status = 'ativa'`);
const estornos = async (): Promise<number> =>
  contar(`movimentacoes where organizacao_id = $1 and tipo = 'estorno'`);

/** Transferência gravada: conciliar a perna de entrada, na outra conta, e estornar as duas (saída antes). */
async function transferenciaEmDisputa(): Promise<Record<'conciliarEntrada' | 'estornar', Escrita>> {
  const pernas = transferencia({ ...e, aPagar: '', aReceber: '' });
  const [, entrada = ''] = await lancar(e, ...pernas);
  const lados = { linhas: [await linhaDe(e, '10.00', e.outraContaId)], movimentacoes: [entrada] };
  const parId = randomUUID();
  return {
    conciliarEntrada: conciliando({ ...e, contaId: e.outraContaId }, lados),
    estornar: async (x) =>
      gravar(
        e,
        pernas.map((perna) => estornoDe(perna, { parId })),
        x,
      ),
  };
}

describe('conciliar uma perna × estornar a transferência', () => {
  it('conciliar antes: o estorno espera na segunda conta e é recusado inteiro', async () => {
    const { conciliarEntrada, estornar } = await transferenciaEmDisputa();
    const erro = await disputar(conciliarEntrada, estornar);
    expect(erro).toMatchObject(recusaCom('42501', 'movimentação conciliada não se estorna'));
    expect([await ativas(), await estornos()]).toEqual([1, 0]);
  });

  it('estornar antes: a conciliação da original espera e passa', async () => {
    const { conciliarEntrada, estornar } = await transferenciaEmDisputa();
    expect(await disputar(estornar, conciliarEntrada)).toBeNull();
    expect([await ativas(), await estornos()]).toEqual([1, 2]);
  });
});

async function parSolto(valor = '-12.90'): Promise<Required<Lados>> {
  return { linhas: [await linhaDe(e, valor)], movimentacoes: [await movimentacaoDe(e, valor)] };
}

describe('conciliar × inativar a conta', () => {
  const inativando: Escrita = async (x) => mudarConta(e.contaId, { ativo: false }, x);

  it('inativar antes: a conciliação espera, relê a conta e é recusada', async () => {
    const erro = await disputar(inativando, conciliando(e, await parSolto()));
    expect(erro).toMatchObject(recusaCom('42501', 'conciliacoes: conta inativa não se concilia'));
    expect(await ativas()).toBe(0);
  });

  it('conciliar antes: a inativação espera e passa; a conciliação fica', async () => {
    expect(await disputar(conciliando(e, await parSolto()), inativando)).toBeNull();
    expect(await ativas()).toBe(1);
  });
});

describe('desfazer a conciliação ×', () => {
  it('desfazer a importação: espera e passa', async () => {
    const { id, importacaoId } = await parConciliado(e);
    expect(await disputar(desfazendoConciliacao(e, id), desfazendo(e, importacaoId))).toBeNull();
    expect(await situacaoDe(id)).toEqual({ status: 'desfeita', itens: 2, ativos: 0 });
    expect(await extratoDe(importacaoId)).toMatchObject([{ anulada: true }]);
  });

  it('conciliar de novo as mesmas: espera e passa', async () => {
    const { id, linhas, movimentacaoId } = await parConciliado(e);
    const refazendo = conciliando(e, { linhas, movimentacoes: [movimentacaoId] });
    expect(await disputar(desfazendoConciliacao(e, id), refazendo)).toBeNull();
    expect(await situacaoDe(id)).toMatchObject({ status: 'desfeita', ativos: 0 });
    expect(await ativas()).toBe(1);
  });
});

describe('conciliar × conciliar', () => {
  it('listas cruzadas, em ordem inversa: a segunda é recusada pelo único, sem impasse (40P01)', async () => {
    const { linhas } = await importarValores(e, ['-1.00', '-2.00', '-3.00']);
    const uma = [await movimentacaoDe(e, '-6.00')];
    const outra = [await movimentacaoDe(e, '-6.00')];
    const erro = await disputar(
      conciliando(e, { linhas, movimentacoes: uma }),
      conciliando(e, { linhas: linhas.toReversed(), movimentacoes: outra }),
    );
    expect(erro).toMatchObject({ code: '23505', constraint: 'conciliacao_itens_linha_uk' });
    expect(await ativas()).toBe(1);
  });

  it('linhas diferentes da mesma conta: a segunda espera e passa', async () => {
    const [primeiro, segundo] = [await parSolto('-1.00'), await parSolto('-2.00')];
    expect(await disputar(conciliando(e, primeiro), conciliando(e, segundo))).toBeNull();
    expect(await ativas()).toBe(2);
  });

  it('contas diferentes não se esperam: a segunda grava com a primeira ainda aberta', async () => {
    const primeiro = await parSolto();
    const naOutra = { ...e, contaId: e.outraContaId };
    const segundo = {
      linhas: [await linhaDe(e, '-2.00', e.outraContaId)],
      movimentacoes: [await movimentacaoDe(e, '-2.00', e.outraContaId)],
    };
    const abertas = await naSessao(e, async (x) => {
      await conciliando(e, primeiro)(x);
      await conciliar(naOutra, segundo);
      return ativas();
    });
    expect([abertas, await ativas()]).toEqual([1, 2]);
  });
});
