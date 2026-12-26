// S6.F3 · cada baixa guarda a pessoa da época (D87), pela rota: cenários 1 a 4 do desenho.
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Cena, lancarOk, novaCena, transferirOk } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { baixarOk } from '../../baixas/__tests__/apoio-da-baixa-multipla.js';
import { estornarOk, noBanco } from '../../baixas/__tests__/apoio-do-estorno.js';
import { pagando } from '../../baixas/__tests__/apoio-do-lote.js';
import { novoTitulo, pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { alterar } from '../../pessoas/__tests__/cenario-de-pessoas.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { trocarPessoa } from './apoio-da-pessoa.js';
import { linhaDe, linhasDe } from './apoio-das-consultas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const pessoasDe = async (cena: Cena, ids: readonly string[]): Promise<unknown[]> => {
  const linhas = await linhasDe(cena);
  return ids.map((id) => linhas.find((linha) => linha.id === id)?.pessoa?.id);
};

describe('a pessoa da época da baixa (D87)', () => {
  it.each([
    ['pagar', true],
    ['receber', false],
  ] as const)('1: a %s, baixa em A, estorno, troca para B e nova baixa: A, A e B', async (tipo, aprovado) => {
    const cena = await novaCena(app);
    const titulo = await novoTitulo(cena, { tipo, aprovado });
    const primeira = await pagarOk(cena, titulo, { valorPago: '1000.00' });
    const { estorno } = await estornarOk(cena, primeira.baixa.id);
    const nova = await trocarPessoa(cena, titulo.tituloId);
    const { versao } = await noBanco(titulo.tituloId);
    const daNova = { valorPago: '1000.00', dataEfetiva: '2026-12-21' };
    const segunda = await pagarOk(cena, { ...titulo, versao }, daNova);

    const ids = [primeira.baixa.id, estorno.id, segunda.baixa.id];
    expect(nova).not.toBe(cena.pessoaId);
    expect(await pessoasDe(cena, ids)).toEqual([cena.pessoaId, cena.pessoaId, nova]);

    const daSegunda = await estornarOk(cena, segunda.baixa.id);
    expect(await pessoasDe(cena, [daSegunda.estorno.id])).toEqual([nova]);
  });

  it('2: a pessoa renomeada aparece com o nome novo e o mesmo id nas linhas antigas', async () => {
    const cena = await novaCena(app);
    const { baixa } = await pagarOk(cena, await novoTitulo(cena), { valorPago: '1000.00' });
    const { estorno } = await estornarOk(cena, baixa.id);
    const nome = 'Fornecedor renomeado';
    statusDe(await alterar(app, cena.sessao, cena.pessoaId).send({ versao: 1, nome }), 200);
    for (const id of [baixa.id, estorno.id]) {
      expect((await linhaDe(cena, id)).pessoa).toEqual({ id: cena.pessoaId, nome });
    }
  });

  it('3: a múltipla de 30000 + 20000 é uma linha com uma pessoa, e o estorno traz a mesma', async () => {
    const cena = await novaCena(app);
    const itens = [
      pagando(await novoTitulo(cena), 0, [30_000n]),
      pagando(await novoTitulo(cena), 0, [20_000n]),
    ];
    const { baixa } = await baixarOk(cena, itens);
    const { estorno } = await estornarOk(cena, baixa.id);
    const comum = { valor: '500.00', pessoa: { id: cena.pessoaId } };
    expect(await linhaDe(cena, baixa.id)).toMatchObject(comum);
    expect(await linhaDe(cena, estorno.id)).toMatchObject(comum);
    expect(await linhasDe(cena)).toHaveLength(2);
  });

  it('4: tarifa, transferência e os estornos delas não têm pessoa', async () => {
    const cena = await novaCena(app);
    const tarifa = await lancarOk(cena);
    const { saida } = await transferirOk(cena);
    await estornarOk(cena, tarifa.id);
    await estornarOk(cena, saida.id);
    const linhas = await linhasDe(cena);
    expect(linhas.map(({ pessoa }) => pessoa)).toEqual(Array(6).fill(null));
  });
});
