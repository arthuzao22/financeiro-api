// S8.3c · D119 (i): categoria no rateio de recorrência ativa ou pausada não muda `analitica` nem `natureza`.
import type { Express } from 'express';
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import {
  agindo,
  corpoMinimo,
  criada,
  criar,
  mudar,
  recusaDe,
} from '../../recorrencias/__tests__/apoio-das-recorrencias.js';
import { type Comando, emOrdem } from '../../titulos/__tests__/apoio-de-corridas.js';
import { referencias, type Referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import { auditoriasDoPlano, esperarRegra } from './apoio-do-plano.js';
import { alterar } from './cenario-de-plano-de-contas.js';

afterAll(async () => {
  await encerrarPools();
  await encerrarTudo();
});

let app: Express;
let ref: Referencias;
beforeEach(async () => {
  app = novaApp();
  ref = await referencias(app);
});

const VIRAR_SINTETICA = { versao: 1, analitica: false, linhaDreId: null };
const TROCAR_NATUREZA = { versao: 1, natureza: 'custo' };
const patch = async (corpo: object, categoria = ref.categorias[0]): Promise<Response> =>
  alterar(app, ref.sessao, { caminho: `/categorias/${categoria}`, corpo });

describe('D119 i: categoria em recorrência viva', () => {
  it('ativa e pausada → 422 sem detalhes nem auditoria; cancelada → livre', async () => {
    const agir = agindo(app, ref);
    const { id } = await criada(app, ref);
    const recusadas = async (): Promise<void> => {
      for (const corpo of [VIRAR_SINTETICA, TROCAR_NATUREZA]) {
        const resposta = await patch(corpo);
        esperarRegra(resposta, 'categoria_em_uso');
        expect(erroDe(resposta).detalhes).toEqual({});
      }
    };
    await recusadas();
    await agir(id, 'pausar', { versao: 1 });
    await recusadas();
    expect(await auditoriasDoPlano(ref.empresa)).toBe(0);
    await agir(id, 'cancelar', { versao: 2 });
    expect((await patch(TROCAR_NATUREZA)).status).toBe(200);
  });

  it('nome segue livre, e a categoria fora do rateio também', async () => {
    await criada(app, ref);
    expect((await patch({ versao: 1, nome: 'Outro nome' })).status).toBe(200);
    expect((await patch(VIRAR_SINTETICA, ref.categorias[1])).status).toBe(200);
  });
});

describe('corridas pela trava da categoria', () => {
  const disputada = (): Comando => ['select 1 from categorias where id = $1 for update', [ref.categorias[0]]];

  it('a recorrência criada antes: a mudança espera e é recusada', async () => {
    const [recorrencia, categoria] = await emOrdem(
      disputada(),
      async () => criar(app, ref.sessao, { corpo: corpoMinimo(ref) }),
      async () => patch(VIRAR_SINTETICA),
    );
    expect(recorrencia.status).toBe(201);
    esperarRegra(categoria, 'categoria_em_uso');
  });

  it('a mudança antes: criar ou editar a recorrência espera e vê a sintética', async () => {
    const rateio = [{ categoriaId: ref.categorias[1], percentual: '100' }];
    const { id } = await criada(app, ref, { rateio });
    const corpo = { versao: 1, rateio: [{ categoriaId: ref.categorias[0], percentual: '100' }] };
    const [categoria, edicao] = await emOrdem(
      disputada(),
      async () => patch(VIRAR_SINTETICA),
      async () => mudar(app, ref.sessao, { metodo: 'patch', url: `/${id}`, corpo }),
    );
    expect(categoria.status).toBe(200);
    expect(recusaDe(edicao).slice(0, 2)).toEqual([422, 'categoria_sintetica']);
  });
});
