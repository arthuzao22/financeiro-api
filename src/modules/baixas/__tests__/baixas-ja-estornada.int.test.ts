// S6.7a · a chave de uma baixa já estornada, nas duas rotas (D83 j; cenário 20): guardada, a resposta daquele
// momento; pela chave do livro, 409, porque não está paga. O estorno aqui é por SQL (a rota tem os testes dela).
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { baixarVarias, corpoDaMultipla, multiplaDe, tituloLido } from './apoio-da-baixa-multipla.js';
import { estornar, semGravar } from './apoio-do-comprovante.js';
import { pagando } from './apoio-do-lote.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  movimentacoesNa,
  novoTitulo,
  pagar,
  pagarOk,
  type RecusaDaBaixa,
  registradaDe,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const CONFLITO = { status: 409, codigo: 'idempotencia_conflito' };
const jaEstornada = (movimentacaoId: string): RecusaDaBaixa => ({
  status: 409,
  codigo: 'baixa_estornada',
  detalhes: { movimentacaoId },
});

/** Pela chave do livro: a da requisição venceu. Prova que nada mudou. */
async function depoisDe48h(
  cena: CenaDePagamento,
  chave: string,
  pedir: () => Promise<Response>,
): Promise<RecusaDaBaixa> {
  await vencerReserva(chave);
  return semGravar(cena, pedir);
}

describe('20: repetir a chave de uma baixa já estornada', () => {
  it('POST /titulos/:id/baixas → a guardada; depois, 409 baixa_estornada, mesmo paga de novo', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const chave = novaChave('baixas');
    const repetir = async (corpo: object = {}): Promise<Response> =>
      pagar(cena, { titulo, corpo: { valorPago: '1000.00', ...corpo } }, { chave });
    const primeira = registradaDe(await repetir());
    await estornar(cena, primeira);
    expect(await saldoDe(cena.contaId)).toBe('10000.00');

    const guardada = await repetir();
    expect(guardada.headers['idempotent-replayed']).toBe('true');
    expect(registradaDe(guardada)).toEqual(primeira);

    expect(await depoisDe48h(cena, chave, repetir)).toEqual(jaEstornada(primeira.baixa.id));
    expect(await saldoDe(cena.contaId)).toBe('10000.00');
    const outroValor = async (): Promise<Response> => repetir({ valorPago: '999.99' });
    expect(await depoisDe48h(cena, chave, outroValor)).toMatchObject(CONFLITO);

    const { versao } = await tituloLido(cena, titulo.tituloId);
    await pagarOk(cena, { ...titulo, versao }, { valorPago: '1000.00' });
    expect(await depoisDe48h(cena, chave, repetir)).toEqual(jaEstornada(primeira.baixa.id));
    expect(await movimentacoesNa(cena.empresa)).toBe(3);
    expect(await saldoDe(cena.contaId)).toBe('9000.00');
  });

  it('POST /baixas → igual, também com as parcelas em outra ordem', async () => {
    const cena = await cenaDePagamento({}, app);
    const [t1, t2] = [await novoTitulo(cena), await novoTitulo(cena)];
    const itens = [pagando(t1, 0, [100_000n]), pagando(t2, 0, [30_000n])];
    const chave = novaChave('multipla');
    const primeira = multiplaDe(await baixarVarias(cena, corpoDaMultipla(cena, itens), { chave }));
    await estornar(cena, primeira);

    const emOutraOrdem = corpoDaMultipla(cena, itens.toReversed());
    const repetir = async (): Promise<Response> => baixarVarias(cena, emOutraOrdem, { chave });
    expect(await depoisDe48h(cena, chave, repetir)).toEqual(jaEstornada(primeira.baixa.id));
    const outra = corpoDaMultipla(cena, itens.slice(1));
    const comOutra = async (): Promise<Response> => baixarVarias(cena, outra, { chave });
    expect(await depoisDe48h(cena, chave, comOutra)).toMatchObject(CONFLITO);
    expect(await movimentacoesNa(cena.empresa)).toBe(2);
    expect(await saldoDe(cena.contaId)).toBe('10000.00');
  });
});
