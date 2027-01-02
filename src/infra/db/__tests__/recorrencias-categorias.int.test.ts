// S8.F1 · migration 10b recorrencias_atraso (D119 i): categoria no rateio de recorrência ativa ou pausada não muda
// analitica nem natureza, e as corridas com a recorrência que nasce ou troca o rateio.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  comoApp,
  dono,
  emCorridaComoApp,
  encerrarPools,
  inserirAnalitica,
  type LadoDaCorrida,
} from './cenario-de-cadastros.js';
import {
  criarEmpresaDeTitulos,
  criarRecorrencia,
  type EmpresaDeTitulos,
  type Escrita,
  inserirRateioDe,
  inserirRecorrencia,
  mudando,
  sessaoDe,
  SISTEMA,
} from './cenario-de-recorrencias.js';
import { recusaCom } from './cenario-do-livro.js';

const EM_USO = { code: '23514', constraint: 'categorias_em_uso' };
const SINTETICA = recusaCom('23514', 'o rateio só aceita categoria analítica');
const VIRAR_SINTETICA = 'analitica = false, linha_dre_id = null';
const TROCAR_NATUREZA = `natureza = 'custo'`;

let e: EmpresaDeTitulos;

beforeEach(async () => {
  e = await criarEmpresaDeTitulos();
});
afterAll(async () => {
  await encerrarPools();
});

const mudandoCategoria =
  (sets: string, id = e.categoriaId): Escrita =>
  async (x) =>
    x.query(`update categorias set ${sets}, versao = versao + 1 where id = $1`, [id]);
const naSessao = (executar: Escrita): LadoDaCorrida => ({ contexto: sessaoDe(e), executar });
const pelaAna = async (escrita: Escrita): Promise<unknown> => comoApp(sessaoDe(e), escrita);
const trocandoRateio =
  (id: string, categoria_id: string): Escrita =>
  async (x) => {
    await x.query(`delete from recorrencia_rateios where recorrencia_id = $1`, [id]);
    await inserirRateioDe({ e, id }, x, { categoria_id });
  };

describe('categorias: em uso por recorrência viva', () => {
  it('ativa e pausada prendem analitica e natureza, também para o dono; o nome segue livre', async () => {
    const id = await criarRecorrencia(e);
    for (const status of ['ativa', 'pausada']) {
      await pelaAna(mudando(id, { status }));
      for (const sets of [VIRAR_SINTETICA, TROCAR_NATUREZA]) {
        await expect(pelaAna(mudandoCategoria(sets)), status).rejects.toMatchObject(EM_USO);
        await expect(mudandoCategoria(sets)(dono), status).rejects.toMatchObject(EM_USO);
      }
    }
    await expect(pelaAna(mudandoCategoria(`nome = 'Sede'`))).resolves.toMatchObject({ rowCount: 1 });
  });

  it.each(['cancelada', 'encerrada'])('%s não prende', async (status) => {
    const id = await criarRecorrencia(e);
    await comoApp(SISTEMA, mudando(id, { status, proxima_data: null }));
    for (const sets of [TROCAR_NATUREZA, VIRAR_SINTETICA]) {
      await expect(pelaAna(mudandoCategoria(sets))).resolves.toMatchObject({ rowCount: 1 });
    }
  });

  it('a categoria que saiu do rateio fica livre, e a que entrou fica presa', async () => {
    const id = await criarRecorrencia(e);
    const nova = await inserirAnalitica({ organizacaoId: e.organizacaoId });
    await pelaAna(trocandoRateio(id, nova));
    await expect(pelaAna(mudandoCategoria(TROCAR_NATUREZA))).resolves.toMatchObject({ rowCount: 1 });
    await expect(pelaAna(mudandoCategoria(TROCAR_NATUREZA, nova))).rejects.toMatchObject(EM_USO);
  });

  it('recorrência de outra empresa não prende', async () => {
    await criarRecorrencia(await criarEmpresaDeTitulos());
    await expect(pelaAna(mudandoCategoria(TROCAR_NATUREZA))).resolves.toMatchObject({ rowCount: 1 });
  });
});

describe('categorias × recorrência: corridas', () => {
  const nascendo: Escrita = async (x) => inserirRecorrencia(e, x);

  it('a recorrência nasce antes: a mudança da categoria espera e é recusada', async () => {
    for (const sets of [VIRAR_SINTETICA, TROCAR_NATUREZA]) {
      const erro = await emCorridaComoApp(naSessao(nascendo), naSessao(mudandoCategoria(sets)));
      expect(erro, sets).toMatchObject(EM_USO);
    }
  });

  it('a troca de rateio entra antes: a mudança da categoria nova espera e é recusada', async () => {
    const id = await criarRecorrencia(e);
    const nova = await inserirAnalitica({ organizacaoId: e.organizacaoId });
    const erro = await emCorridaComoApp(
      naSessao(trocandoRateio(id, nova)),
      naSessao(mudandoCategoria(TROCAR_NATUREZA, nova)),
    );
    expect(erro).toMatchObject(EM_USO);
  });

  it('a categoria vira sintética antes: nascer ou trocar o rateio espera e é recusado', async () => {
    const id = await criarRecorrencia(e);
    const nova = await inserirAnalitica({ organizacaoId: e.organizacaoId });
    const trocando = await emCorridaComoApp(
      naSessao(mudandoCategoria(VIRAR_SINTETICA, nova)),
      naSessao(trocandoRateio(id, nova)),
    );
    expect(trocando).toMatchObject(SINTETICA);
    e = await criarEmpresaDeTitulos();
    const criando = await emCorridaComoApp(naSessao(mudandoCategoria(VIRAR_SINTETICA)), naSessao(nascendo));
    expect(criando).toMatchObject(SINTETICA);
  });

  it('a natureza muda antes: a recorrência espera e nasce com a categoria já mudada', async () => {
    expect(
      await emCorridaComoApp(naSessao(mudandoCategoria(TROCAR_NATUREZA)), naSessao(nascendo)),
    ).toBeNull();
  });
});
