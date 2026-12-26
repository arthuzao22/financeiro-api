// S7.2a · migration 09 extratos: duas transações reais na mesma conta. A segunda espera a trava da primeira
// (conferido em pg_locks, sem pausa fixa) e decide com o que ficou gravado.
import { afterAll, describe, expect, it } from 'vitest';
import { emCorridaComoApp, encerrarPools, type LadoDaCorrida } from './cenario-de-cadastros.js';
import {
  abrir,
  confirmando,
  criarEmpresaDeExtratos,
  desfazendo,
  type EmpresaDeExtratos,
  type Escrita,
  extratoDe,
  importar,
  inserirPrevia,
  mudar,
  mudarConta,
  naSessao,
  prepararImportacao,
  sessaoDe,
  statusDe,
} from './cenario-de-extratos.js';
import { recusaCom } from './cenario-do-livro.js';

afterAll(async () => {
  await encerrarPools();
});

/** O primeiro escreve e segura; o segundo espera; devolve o erro do segundo (ou null). */
async function disputar(e: EmpresaDeExtratos, primeiro: Escrita, segundo: Escrita): Promise<unknown> {
  const lado = (executar: Escrita): LadoDaCorrida => ({ contexto: sessaoDe(e), executar });
  return emCorridaComoApp(lado(primeiro), lado(segundo));
}

const abrindo =
  (e: EmpresaDeExtratos): Escrita =>
  async (x) =>
    abrir(e, x);
const mudandoCorte =
  (e: EmpresaDeExtratos): Escrita =>
  async (x) =>
    mudarConta(e.contaId, { data_saldo_inicial: '2026-12-20' }, x);

describe('importação: abrir e confirmar', () => {
  it('duas abertas ao mesmo tempo na mesma conta: só uma fica', async () => {
    const e = await criarEmpresaDeExtratos();
    const erro = await disputar(e, abrindo(e), abrindo(e));
    expect(erro).toMatchObject({ code: '23505', constraint: 'importacoes_extrato_aberta_uk' });
  });

  it('confirmar duas vezes: a segunda é recusada e o extrato não dobra', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await prepararImportacao(e);
    const erro = await disputar(e, confirmando(e, id), confirmando(e, id));
    expect(erro).toMatchObject(recusaCom('42501', 'transição de confirmada para confirmada'));
    expect(await extratoDe(id)).toHaveLength(1);
  });

  it('descartar × gravar a prévia: a linha não entra na descartada', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await naSessao(e, async (x) => abrir(e, x));
    const descartar: Escrita = async (x) => mudar(id, { status: 'descartada' }, x);
    const erro = await disputar(e, descartar, async (x) => inserirPrevia({ ...e, id }, [{}], x));
    expect(erro).toMatchObject(recusaCom('42501', 'só a importação em processamento'));
  });
});

describe('importação × corte da conta', () => {
  it('confirmar antes: a mudança do corte espera e é recusada', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await prepararImportacao(e);
    const erro = await disputar(e, confirmando(e, id), mudandoCorte(e));
    expect(erro).toMatchObject(recusaCom('42501', 'conta com movimentação não muda'));
    expect(await extratoDe(id)).toHaveLength(1);
  });

  it('corte antes: a confirmação espera, vê o corte novo e é recusada', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await prepararImportacao(e);
    const erro = await disputar(e, mudandoCorte(e), confirmando(e, id));
    expect(erro).toMatchObject(recusaCom('23514', 'anterior ao saldo inicial'));
    expect(await statusDe(id)).toBe('pronta');
  });
});

describe('D97: desfazer em corrida', () => {
  it('desfazer × abrir: a nova espera e abre com tudo já anulado', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await importar(e);
    expect(await disputar(e, desfazendo(e, id), abrindo(e))).toBeNull();
    expect(await extratoDe(id)).toMatchObject([{ anulada: true }]);
  });

  it('abrir × desfazer: o desfazer espera, vê a aberta e é recusado', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await importar(e);
    const erro = await disputar(e, abrindo(e), desfazendo(e, id));
    expect(erro).toMatchObject(recusaCom('42501', 'há importação aberta na conta'));
    expect(await extratoDe(id)).toMatchObject([{ anulada: false }]);
  });

  it('confirmar × desfazer: o desfazer espera e anula tudo o que entrou', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await prepararImportacao(e, [{}, {}]);
    expect(await disputar(e, confirmando(e, id), desfazendo(e, id))).toBeNull();
    expect(await statusDe(id)).toBe('desfeita');
    expect(await extratoDe(id)).toMatchObject([{ anulada: true }, { anulada: true }]);
  });
});
