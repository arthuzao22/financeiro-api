// P-49 em corrida: mover para fora do alcance × lançar, rejeitar e reenviar título na folha. Em qualquer
// ordem, nenhum 5xx nem impasse, e mover que passou com regra ativa sempre deixa o aviso. Sem sleep.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe } from '../../auth/__tests__/cenario-de-auth.js';
import { lancar } from '../../titulos/__tests__/apoio-de-alcada.js';
import { emOrdem, NA_ABERTURA, statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { reenviar } from '../../titulos/__tests__/apoio-de-reenvio.js';
import { historicoDe } from './apoio-da-central.js';
import {
  eventosDeAlcance,
  type MesaDaArvore,
  mesaDaArvore,
  mover,
  pendenteNaFolha,
  PRESO,
  rejeitadoNaFolha,
  todoNaFolha,
} from './apoio-de-alcance.js';
import { rejeitar, tituloAgora } from './apoio-de-decisoes.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

type Pedido = () => Promise<Response>;

/** Os dois ao mesmo tempo; nas rodadas ímpares o segundo sai primeiro. */
async function juntos(rodada: number, a: Pedido, b: Pedido): Promise<[Response, Response]> {
  if (rodada % 2 === 0) return Promise.all([a(), b()]);
  const [segunda, primeira] = await Promise.all([b(), a()]);
  return [primeira, segunda];
}

const recusa = (r: Response): string => `${String(r.status)} ${erroDe(r).codigo}`;
const RODADAS = [0, 1, 2, 3];

describe.each(['categoria', 'centro_custo'] as const)('P-49 corrida · mover %s', (especie) => {
  const daArvore = async (): Promise<MesaDaArvore> => mesaDaArvore(especie);

  it.each(RODADAS)('rodada %i: financeiro move × título lançado na folha', async (rodada) => {
    const m = await daArvore();
    const [movida, titulo] = await juntos(
      rodada,
      async () => mover(m, { por: m.fabio }),
      async () => lancar(m, '9000.00', todoNaFolha(m)),
    );
    statusDe(titulo, 201);
    if (movida.status !== 200) expect(recusa(movida)).toBe(PRESO);
    expect(await eventosDeAlcance(m)).toHaveLength(movida.status === 200 ? 1 : 0);
  });

  it.each(RODADAS)('rodada %i: financeiro move × rejeitar: barrado antes e depois', async (rodada) => {
    const m = await daArvore();
    const t = await pendenteNaFolha(m);
    const [s] = await historicoDe(m, m.caio, t.id);
    const [movida, decidida] = await juntos(
      rodada,
      async () => mover(m, { por: m.fabio }),
      async () => rejeitar(m, s?.id ?? '', m.ana),
    );
    expect(recusa(movida)).toBe(PRESO);
    statusDe(decidida, 200);
    expect((await tituloAgora(m, t.id)).status).toBe('rejeitado');
  });

  it.each(RODADAS)('rodada %i: administrador move × reenviar o rejeitado', async (rodada) => {
    const m = await daArvore();
    const t = await rejeitadoNaFolha(m);
    const [movida, reenviada] = await juntos(
      rodada,
      async () => mover(m, { por: m.eva }),
      async () => reenviar(m, t, { por: m.caio }),
    );
    statusDe(movida, 200);
    statusDe(reenviada, 200);
    expect(await eventosDeAlcance(m)).toHaveLength(1);
    expect(['aberto', 'aguardando_aprovacao']).toContain((await tituloAgora(m, t.id)).status);
  });

  it('título lançado e ainda não confirmado: mover a folha passa, sem ver o título, mas o aviso sai', async () => {
    const m = await daArvore();
    const [titulo, movida] = await emOrdem(
      NA_ABERTURA,
      async () => lancar(m, '9000.00', todoNaFolha(m)),
      async () => mover(m, { por: m.fabio, id: m.folha }),
    );
    statusDe(titulo, 201);
    statusDe(movida, 200);
    expect(await eventosDeAlcance(m)).toHaveLength(1);
  });
});
