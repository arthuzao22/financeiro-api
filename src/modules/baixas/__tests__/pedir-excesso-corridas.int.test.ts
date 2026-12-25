// S6.4e3 (QA) · corridas de POST /titulos/:id/baixas/excesso com outro pedido, a decisão, a edição e a baixa (RN-08,
// RN-18; D74, D76, D77). Nunca 5xx, nunca dois pendentes na parcela, nunca quem pediu decidindo. As esperas são por
// trava, sem sleep fixo.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { emOrdem } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  ALTERADO,
  cenaDeCorrida,
  type CenaDeCorrida,
  DESNECESSARIO,
  falhas,
  incoerentes,
  noTitulo,
  pedirPor,
  quitar,
  resultado,
  statusDo,
  TETO,
  trocar,
  umTitulo,
} from './apoio-de-corridas-do-excesso.js';
import { aprovar, pedidoDe, pedirOk, solicitantesDe } from './apoio-do-pedido-de-excesso.js';
import { corpoDe } from './apoio-do-teto.js';
import type { TituloDaCena } from './cenario-da-rota-de-baixas.js';

const app = novaApp();
let cena: CenaDeCorrida;

beforeEach(async () => {
  cena = await cenaDeCorrida(app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('Dois pedidos', () => {
  it('o mesmo teto: o segundo espera e recebe o do primeiro', async () => {
    const titulo = await umTitulo(cena);
    const [um, dois] = await emOrdem(
      noTitulo(titulo),
      async () => pedirPor(cena, titulo, cena.ana),
      async () => pedirPor(cena, titulo, cena.bia),
    );
    const [primeiro, segundo] = [pedidoDe(um), pedidoDe(dois)];
    expect([primeiro.nova, segundo]).toEqual([true, { ...primeiro, nova: false }]);
    expect(await solicitantesDe(primeiro.solicitacao.id)).toEqual([cena.ana.usuarioId]);
  });

  it('tetos diferentes: o segundo substitui e soma quem pediu', async () => {
    const titulo = await umTitulo(cena);
    const [um, dois] = await emOrdem(
      noTitulo(titulo),
      async () => pedirPor(cena, titulo, cena.ana),
      async () => pedirPor(cena, titulo, { ...cena.bia, teto: TETO + 1n }),
    );
    const ids = [pedidoDe(um), pedidoDe(dois)].map(({ solicitacao }) => solicitacao.id);
    expect(await Promise.all(ids.map(statusDo))).toEqual(['substituida', 'pendente']);
    expect(await solicitantesDe(ids[1] ?? '')).toEqual([cena.ana.usuarioId, cena.bia.usuarioId]);
    expect(await incoerentes(cena)).toEqual([]);
  });
});

describe('Pedido × aprovação', () => {
  /** Quem paga pediu; Ana decide ou refaz o pedido. */
  async function comPendente(): Promise<{ readonly titulo: TituloDaCena; readonly id: string }> {
    const titulo = await umTitulo(cena);
    const { solicitacao } = await pedirOk(cena, { titulo, corpo: corpoDe(100_000n, TETO) });
    return { titulo, id: solicitacao.id };
  }

  it('o pedido antes: substitui, e a aprovação do antigo leva 409', async () => {
    const { titulo, id } = await comPendente();
    const respostas = await emOrdem(
      noTitulo(titulo),
      async () => pedirPor(cena, titulo, { ...cena.bia, teto: TETO + 1n }),
      async () => aprovar(cena, { id, por: cena.ana.sessao }),
    );
    expect(respostas.map(resultado)).toEqual([201, ALTERADO]);
    expect(await statusDo(id)).toBe('substituida');
  });

  it.each([
    ['o mesmo teto: não precisa mais', TETO, DESNECESSARIO],
    ['um teto maior: abre outro', TETO + 1n, 201],
  ])('a aprovação antes; %s', async (_nome, teto, esperado) => {
    const { titulo, id } = await comPendente();
    const respostas = await emOrdem(
      noTitulo(titulo),
      async () => aprovar(cena, { id, por: cena.ana.sessao }),
      async () => pedirPor(cena, titulo, { ...cena.bia, teto }),
    );
    expect(respostas.map(resultado)).toEqual([200, esperado]);
    expect(await statusDo(id)).toBe('aprovada');
  });

  it('solto: Ana refaz o pedido e aprova o antigo, enquanto Bia faz o mesmo: ninguém decide o que pediu', async () => {
    for (const rodada of [1n, 2n, 3n, 4n]) {
      const { titulo, id } = await comPendente();
      const respostas = await Promise.all([
        pedirPor(cena, titulo, { ...cena.ana, teto: TETO + rodada }),
        pedirPor(cena, titulo, { ...cena.bia, teto: TETO + rodada * 10n }),
        aprovar(cena, { id, por: cena.ana.sessao }),
        aprovar(cena, { id, por: cena.bia.sessao }),
      ]);
      expect(falhas(respostas)).toEqual([]);
      expect(await incoerentes(cena)).toEqual([]);
    }
  });
});

describe('Pedido × edição que troca a parcela', () => {
  it('a edição antes: o pedido leva 409; o pedido antes: a edição o encerra', async () => {
    const [a, b] = [await umTitulo(cena), await umTitulo(cena)];
    const edicaoAntes = await emOrdem(
      noTitulo(a),
      async () => trocar(cena, a),
      async () => pedirPor(cena, a, cena.ana),
    );
    expect(edicaoAntes.map(resultado)).toEqual([200, ALTERADO]);

    const [pedido, edicao] = await emOrdem(
      noTitulo(b),
      async () => pedirPor(cena, b, cena.ana),
      async () => trocar(cena, b),
    );
    expect(resultado(edicao)).toBe(200);
    expect(await statusDo(pedidoDe(pedido).solicitacao.id)).toBe('cancelada');
    expect(await incoerentes(cena)).toEqual([]);
  });
});

describe('Pedido × liquidação', () => {
  it('a baixa antes: o pedido leva 409; o pedido antes: a baixa o encerra', async () => {
    const [a, b] = [await umTitulo(cena), await umTitulo(cena)];
    const baixaAntes = await emOrdem(
      noTitulo(a),
      async () => quitar(cena, a),
      async () => pedirPor(cena, a, cena.ana),
    );
    expect(baixaAntes.map(resultado)).toEqual([201, ALTERADO]);

    const [pedido, baixa] = await emOrdem(
      noTitulo(b),
      async () => pedirPor(cena, b, cena.ana),
      async () => quitar(cena, b),
    );
    expect(resultado(baixa)).toBe(201);
    expect(await statusDo(pedidoDe(pedido).solicitacao.id)).toBe('cancelada');
    expect(await incoerentes(cena)).toEqual([]);
  });
});
