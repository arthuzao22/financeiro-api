// S4.F1 · D56 (P-36), corrida: PATCH /categorias/:id (virar sintética ou trocar a natureza) ao mesmo
// tempo que POST /titulos ou PATCH /titulos/:id põe a categoria no rateio. Em qualquer ordem de
// chegada: nenhum 5xx nem deadlock (40P01), só 200/201/409/422, e nunca termina com rateio de título
// não cancelado em categoria sintética (conferido no banco, como dono, sem RLS).
// Sem sleep: as duas requisições saem juntas (Promise.all), alternando quem sai primeiro por rodada.
import type { Express } from 'express';
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { corpoUnico, criarNa, editar, percentual } from '../../titulos/__tests__/apoio-de-edicao.js';
import { criar, referencias, type Referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import { alterar } from './cenario-de-plano-de-contas.js';

afterAll(async () => {
  await encerrarPools();
  await encerrarTudo();
});

let app: Express;

beforeEach(() => {
  app = novaApp();
});

const RODADAS = 6;
const ACEITOS = [200, 201, 409, 422];
const VIRAR_SINTETICA = { versao: 1, analitica: false, linhaDreId: null };
const TROCAR_NATUREZA = { versao: 1, natureza: 'custo' };

type Pedido = () => Promise<Response>;

/** Os dois pedidos ao mesmo tempo; nas rodadas ímpares o segundo sai primeiro. */
async function juntos(rodada: number, categoria: Pedido, titulo: Pedido): Promise<[Response, Response]> {
  if (rodada % 2 === 0) return Promise.all([categoria(), titulo()]);
  const [t, c] = await Promise.all([titulo(), categoria()]);
  return [c, t];
}

/** Só 200/201/409/422; nunca 5xx (inclui o deadlock 40P01 traduzido em 500). */
function semFalhaInterna(...respostas: readonly Response[]): void {
  for (const resposta of respostas) {
    expect(ACEITOS, JSON.stringify(resposta.body)).toContain(resposta.status);
    expect(JSON.stringify(resposta.body)).not.toContain('40P01');
  }
}

const sucesso = (resposta: Response): boolean => resposta.status < 300;

/** A recusa esperada de cada lado, quando o outro ganhou. */
function recusouCom(resposta: Response, codigo: string): void {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(422);
  expect(erroDe(resposta).codigo).toBe(codigo);
}

/** Invariante D56 no banco: rateios de título não cancelado da empresa em categoria sintética. */
async function rateiosEmSintetica(organizacaoId: string): Promise<number> {
  const { rows } = await dono.query<{ total: number }>(
    `select count(*)::int as total
       from titulo_rateios r
       join titulos t on t.organizacao_id = r.organizacao_id and t.id = r.titulo_id
       join categorias c on c.organizacao_id = r.organizacao_id and c.id = r.categoria_id
      where r.organizacao_id = $1 and t.status <> 'cancelado' and c.analitica = false`,
    [organizacaoId],
  );
  return rows[0]?.total ?? 0;
}

/** Categoria como gravada (analítica, natureza, versão). */
async function categoriaGravada(
  id: string,
): Promise<{ analitica: boolean; natureza: string; versao: number }> {
  const { rows } = await dono.query<{ analitica: boolean; natureza: string; versao: number }>(
    `select analitica, natureza::text as natureza, versao from categorias where id = $1`,
    [id],
  );
  const [linha] = rows;
  if (linha === undefined) throw new Error(`categoria ${id} não encontrada`);
  return linha;
}

/** Quantos rateios de título não cancelado da empresa estão na categoria. */
async function rateiosNaCategoria(categoriaId: string): Promise<number> {
  const { rows } = await dono.query<{ total: number }>(
    `select count(*)::int as total
       from titulo_rateios r
       join titulos t on t.organizacao_id = r.organizacao_id and t.id = r.titulo_id
      where r.categoria_id = $1 and t.status <> 'cancelado'`,
    [categoriaId],
  );
  return rows[0]?.total ?? 0;
}

const patchDaCategoria =
  (ref: Referencias, corpo: object): Pedido =>
  async () =>
    alterar(app, ref.sessao, { caminho: `/categorias/${ref.categorias[0]}`, corpo });

/** Um título da empresa com o rateio todo na 2ª categoria (a 1ª fica livre). */
async function tituloNaOutraCategoria(ref: Referencias): Promise<{ id: string }> {
  const corpo = {
    ...corpoUnico(ref, '100.00', '2027-06-10'),
    rateio: percentual([ref.categorias[1], '100']),
  };
  return criarNa({ app, ref }, corpo);
}

/** PATCH do título que troca o rateio para a 1ª categoria (a disputada). */
const rateioParaADisputada =
  (ref: Referencias, tituloId: string): Pedido =>
  async () =>
    editar(app, ref.sessao, {
      id: tituloId,
      corpo: { versao: 1, rateio: percentual([ref.categorias[0], '100']) },
    });

const rodadas = Array.from({ length: RODADAS }, (_, i) => i);

describe('D56 (P-36) corrida: categoria virando sintética × título entrando no rateio', () => {
  it.for(rodadas)(
    'RN-02 · rodada %i: × POST /titulos → exatamente um passa, invariante no banco',
    async (rodada, { annotate }) => {
      const ref = await referencias(app);
      const criarTitulo: Pedido = async () => criar(app, ref.sessao, corpoUnico(ref, '100.00', '2027-06-10'));

      const [categoria, titulo] = await juntos(rodada, patchDaCategoria(ref, VIRAR_SINTETICA), criarTitulo);

      semFalhaInterna(categoria, titulo);
      await annotate(`categoria ${String(categoria.status)} · título ${String(titulo.status)}`);
      expect([sucesso(categoria), sucesso(titulo)].filter(Boolean)).toHaveLength(1);
      if (sucesso(categoria)) recusouCom(titulo, 'categoria_sintetica');
      else recusouCom(categoria, 'categoria_em_uso');
      expect(await rateiosEmSintetica(ref.empresa)).toBe(0);
      expect((await categoriaGravada(ref.categorias[0])).analitica).toBe(sucesso(titulo));
    },
  );

  it.for(rodadas)(
    'RN-02 · rodada %i: × PATCH /titulos/:id → exatamente um passa, invariante no banco',
    async (rodada, { annotate }) => {
      const ref = await referencias(app);
      const t = await tituloNaOutraCategoria(ref);

      const [categoria, titulo] = await juntos(
        rodada,
        patchDaCategoria(ref, VIRAR_SINTETICA),
        rateioParaADisputada(ref, t.id),
      );

      semFalhaInterna(categoria, titulo);
      await annotate(`categoria ${String(categoria.status)} · título ${String(titulo.status)}`);
      expect([sucesso(categoria), sucesso(titulo)].filter(Boolean)).toHaveLength(1);
      if (sucesso(categoria)) recusouCom(titulo, 'categoria_sintetica');
      else recusouCom(categoria, 'categoria_em_uso');
      expect(await rateiosEmSintetica(ref.empresa)).toBe(0);
      expect(await rateiosNaCategoria(ref.categorias[0])).toBe(sucesso(titulo) ? 1 : 0);
    },
  );
});

describe('D56 (P-36) corrida: troca de natureza × PATCH /titulos/:id pondo a categoria no rateio', () => {
  it.for(rodadas)(
    'RN-02 · rodada %i: o título sempre passa; a natureza só muda se chegou antes',
    async (rodada, { annotate }) => {
      const ref = await referencias(app);
      const t = await tituloNaOutraCategoria(ref);

      const [categoria, titulo] = await juntos(
        rodada,
        patchDaCategoria(ref, TROCAR_NATUREZA),
        rateioParaADisputada(ref, t.id),
      );

      semFalhaInterna(categoria, titulo);
      await annotate(`categoria ${String(categoria.status)} · título ${String(titulo.status)}`);
      expect(titulo.status, JSON.stringify(titulo.body)).toBe(200);
      if (!sucesso(categoria)) recusouCom(categoria, 'categoria_em_uso');
      const gravada = await categoriaGravada(ref.categorias[0]);
      expect(gravada).toEqual(
        sucesso(categoria)
          ? { analitica: true, natureza: 'custo', versao: 2 }
          : { analitica: true, natureza: 'despesa', versao: 1 },
      );
      expect(await rateiosNaCategoria(ref.categorias[0])).toBe(1);
      expect(await rateiosEmSintetica(ref.empresa)).toBe(0);
    },
  );

  it('RN-02: depois da corrida, com o rateio já gravado, a natureza não muda mais → 422 categoria_em_uso', async () => {
    const ref = await referencias(app);
    const t = await tituloNaOutraCategoria(ref);
    await juntos(0, patchDaCategoria(ref, TROCAR_NATUREZA), rateioParaADisputada(ref, t.id));
    const { versao } = await categoriaGravada(ref.categorias[0]);

    const resposta = await patchDaCategoria(ref, { versao, natureza: 'receita' })();

    recusouCom(resposta, 'categoria_em_uso');
    expect((await categoriaGravada(ref.categorias[0])).versao).toBe(versao);
  });
});
