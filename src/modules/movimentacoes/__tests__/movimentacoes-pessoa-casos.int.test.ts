// S6.F3 · a pessoa da época (D87) em sequências longas: parciais, ida e volta, múltipla e repetição.
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { type Cena, novaCena } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import {
  baixarOk,
  corpoDaMultipla,
  multiplaRecusada,
} from '../../baixas/__tests__/apoio-da-baixa-multipla.js';
import { estornadaDe, estornarOk, noBanco, pedirEstorno } from '../../baixas/__tests__/apoio-do-estorno.js';
import { pagando } from '../../baixas/__tests__/apoio-do-lote.js';
import {
  gravadoNa,
  novoTitulo,
  pagarOk,
  type TituloDaCena,
  vencerReserva,
} from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { outraPessoa, pedirTroca, pessoasNoLivro, trocarPessoa } from './apoio-da-pessoa.js';
import { linhaDe, linhasDe } from './apoio-das-consultas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const atual = async (titulo: TituloDaCena): Promise<TituloDaCena> => ({
  ...titulo,
  versao: (await noBanco(titulo.tituloId)).versao,
});

const pagarAgora = async (cena: Cena, titulo: TituloDaCena, valorPago: string): Promise<string> =>
  (await pagarOk(cena, await atual(titulo), { valorPago, dataEfetiva: '2026-12-21' })).baixa.id;

describe('cada linha com a sua pessoa (D87)', () => {
  it('A → B → C → A, pagando e estornando em cada uma: oito linhas, no banco e na lista', async () => {
    const cena = await novaCena(app);
    const titulo = await novoTitulo(cena);
    const pessoas = [cena.pessoaId, await outraPessoa(cena), await outraPessoa(cena), cena.pessoaId];
    const ids: string[] = [];
    for (const [i, pessoa] of pessoas.entries()) {
      if (i > 0) await trocarPessoa(cena, titulo.tituloId, pessoa);
      const baixa = await pagarAgora(cena, titulo, '1000.00');
      ids.push(baixa, (await estornarOk(cena, baixa)).estorno.id);
    }
    const esperadas = pessoas.flatMap((pessoa) => [pessoa, pessoa]);
    expect(await pessoasNoLivro(cena)).toEqual(esperadas);
    const linhas = new Map((await linhasDe(cena)).map((linha) => [linha.id, linha.pessoa?.id]));
    expect(ids.map((id) => linhas.get(id))).toEqual(esperadas);
  });

  it('enquanto uma parcial vale, o título não troca de pessoa; estornada a última, troca', async () => {
    const cena = await novaCena(app);
    const titulo = await novoTitulo(cena);
    const nova = await outraPessoa(cena);
    const primeira = await pagarAgora(cena, titulo, '300.00');
    const segunda = await pagarAgora(cena, titulo, '200.00');
    await estornarOk(cena, primeira);

    const antes = await gravadoNa(cena);
    const recusa = await pedirTroca(cena, { ...(await atual(titulo)), pessoaId: nova });
    expect([recusa.status, erroDe(recusa).codigo]).toEqual([422, 'titulo_com_baixas']);
    expect(await gravadoNa(cena)).toEqual(antes);

    await estornarOk(cena, segunda);
    await trocarPessoa(cena, titulo.tituloId, nova);
    await pagarAgora(cena, titulo, '400.00');
    expect(await pessoasNoLivro(cena)).toEqual([...Array<string>(4).fill(cena.pessoaId), nova]);
  });

  it('múltipla: estornada em A, só repete com todos em B, e o estorno dela é de B', async () => {
    const cena = await novaCena(app);
    const parcelas = [{ valor: '900.00', vencimento: '2026-12-01' }];
    const [um, outro] = [await novoTitulo(cena), await novoTitulo(cena, { total: '900.00', parcelas })];
    const itens = async (): Promise<ReturnType<typeof pagando>[]> => [
      pagando(await atual(um), 0, [30_000n]),
      pagando(await atual(outro), 0, [20_000n]),
    ];
    const emA = await baixarOk(cena, await itens());
    const estornoDeA = await estornarOk(cena, emA.baixa.id);
    const nova = await trocarPessoa(cena, um.tituloId);

    const misturada = await multiplaRecusada(cena, corpoDaMultipla(cena, await itens()));
    expect(misturada).toMatchObject({ status: 422, codigo: 'baixa_multipla_pessoas_diferentes' });

    await trocarPessoa(cena, outro.tituloId, nova);
    const dataEfetiva = '2026-12-21';
    const emB = await baixarOk(cena, await itens(), { dataEfetiva });
    const estornoDeB = await estornarOk(cena, emB.baixa.id);
    const ids = [emA.baixa.id, estornoDeA.estorno.id, emB.baixa.id, estornoDeB.estorno.id];
    const linhas = await Promise.all(ids.map(async (id) => linhaDe(cena, id)));
    expect(linhas.map(({ pessoa }) => pessoa?.id)).toEqual([cena.pessoaId, cena.pessoaId, nova, nova]);
    expect(linhas.map(({ titulos }) => titulos.length)).toEqual([2, 2, 2, 2]);
  });

  it('o estorno repetido com a mesma chave, depois da troca, é o mesmo e continua de A', async () => {
    const cena = await novaCena(app);
    const titulo = await novoTitulo(cena);
    const id = await pagarAgora(cena, titulo, '1000.00');
    const chave = novaChave('estorno');
    const { estorno } = estornadaDe(await pedirEstorno(cena, { id }, { chave }));
    await trocarPessoa(cena, titulo.tituloId);
    await vencerReserva(chave);

    const repetido = estornadaDe(await pedirEstorno(cena, { id }, { chave }));
    expect(repetido.estorno).toEqual(estorno);
    expect(await pessoasNoLivro(cena)).toEqual([cena.pessoaId, cena.pessoaId]);
  });
});
