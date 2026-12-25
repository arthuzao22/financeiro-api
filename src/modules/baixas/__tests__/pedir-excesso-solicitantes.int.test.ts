// S6.4e3 (QA) · quem não pode decidir o pedido de excesso (RN-08; D74 d, D76 e, D77 g, j), pela rota: a lista que
// a API calcula é a que o gatilho exige (outra daria 500), e ninguém dela decide.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inserirRegra, porPessoas } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { editar, manual, parcela } from '../../titulos/__tests__/apoio-de-edicao.js';
import { tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  aprovar,
  desativarRegra,
  emVigor,
  type MembroLogado,
  novoMembro,
  pedirOk,
  rejeitar,
  solicitantesDe,
  trocarParcelas,
} from './apoio-do-pedido-de-excesso.js';
import { corpoDe, EM_DIA, novaSala, reais, type Sala, semAprovacao } from './apoio-do-teto.js';
import type { TituloDaCena } from './cenario-da-rota-de-baixas.js';

/** Uma empresa no arquivo todo. Os quatro pagam, editam e decidem; nenhum criou os títulos. */
const NOMES = ['ana', 'bruno', 'carla', 'dora'] as const;
type Nome = (typeof NOMES)[number];
const app = novaApp();
let sala: Sala;
let gente: Readonly<Record<Nome, MembroLogado>>;

beforeAll(async () => {
  sala = await novaSala(app);
  gente = {
    ana: await novoMembro(sala),
    bruno: await novoMembro(sala),
    carla: await novoMembro(sala),
    dora: await novoMembro(sala),
  };
  await desativarRegra(sala.regra);
  const niveis = [
    porPessoas(
      1,
      1,
      Object.values(gente).map(({ usuarioId }) => usuarioId),
    ),
  ];
  await inserirRegra({ organizacaoId: sala.empresa, valorMinimo: '5000.00', niveis });
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** `quem` pede a multa na parcela e devolve o id do pedido novo. */
async function pede(quem: Nome, titulo: TituloDaCena, indice = 0): Promise<string> {
  const corpo = corpoDe(1_000n, 5_000_000n, { parcelaId: titulo.parcelas[indice] });
  const { nova, solicitacao } = await pedirOk(sala, { titulo, corpo }, gente[quem].sessao);
  expect(nova).toBe(true);
  return solicitacao.id;
}

/** Os nomes da lista gravada, na ordem alfabética, e quem pediu por último. */
async function lista(id: string): Promise<unknown> {
  const quem = await solicitantesDe(id);
  if (!Array.isArray(quem)) throw new Error('pedido sem solicitantes');
  const nomes = quem.map((usuarioId) => NOMES.find((nome) => gente[nome].usuarioId === usuarioId));
  return { todos: nomes.toSorted(), ultimo: nomes.at(-1) };
}

const decide = async (quem: Nome, id: string, como = rejeitar): Promise<void> => {
  statusDe(await como(sala, { id, por: gente[quem].sessao }), 200);
};

/** Aprovar e rejeitar: 403. Quem também editou o título é barrado antes, por isso. */
async function naoDecide(quem: Nome, id: string, codigo = 'aprovador_e_solicitante'): Promise<void> {
  for (const como of [aprovar, rejeitar]) {
    const resposta = await como(sala, { id, por: gente[quem].sessao });
    expect([resposta.status, erroDe(resposta).codigo], quem).toEqual([403, codigo]);
  }
}

const trocar = async (quem: Nome, titulo: TituloDaCena): Promise<TituloDaCena> =>
  trocarParcelas(sala, titulo, { por: gente[quem].sessao, valores: titulo.parcelas.map(() => 100_000n) });
const umaParcela = async (): Promise<TituloDaCena> => semAprovacao(sala, [100_000n]);
const duasParcelas = async (): Promise<TituloDaCena> => semAprovacao(sala, [100_000n, 100_000n]);

describe('Na mesma parcela', () => {
  it('pedido decidido não deixa ninguém para o seguinte: só quem pede agora', async () => {
    const titulo = await umaParcela();
    await decide('carla', await pede('ana', titulo));

    const segundo = await pede('bruno', titulo);

    expect(await lista(segundo)).toEqual({ todos: ['bruno'], ultimo: 'bruno' });
    await naoDecide('bruno', segundo);
    await decide('ana', segundo, aprovar);
  });

  it('três pessoas em sequência, com a primeira repetindo: todas na lista, sem repetir', async () => {
    const titulo = await umaParcela();
    const quem: readonly Nome[] = ['ana', 'bruno', 'carla', 'ana'];
    let id = '';
    for (const [i, nome] of quem.entries()) {
      const corpo = corpoDe(1_000n, 5_000_000n + BigInt(i));
      ({
        solicitacao: { id },
      } = await pedirOk(sala, { titulo, corpo }, gente[nome].sessao));
    }
    expect(await lista(id)).toEqual({ todos: ['ana', 'bruno', 'carla'], ultimo: 'ana' });
    for (const nome of ['ana', 'bruno', 'carla'] as const) await naoDecide(nome, id);
    await decide('dora', id, aprovar);
  });
});

describe('Parcela trocada na edição', () => {
  it('Ana pede na P1, Bruno troca e pede na P2: ninguém dos dois decide; decidido, a lista recomeça', async () => {
    const titulo = await umaParcela();
    await pede('ana', titulo);
    const trocado = await trocar('bruno', titulo);
    const naP2 = await pede('bruno', trocado);
    expect(await lista(naP2)).toEqual({ todos: ['ana', 'bruno'], ultimo: 'bruno' });
    await naoDecide('ana', naP2);
    await naoDecide('bruno', naP2, 'aprovador_e_editor');
    await decide('carla', naP2);

    const depois = await pede('dora', trocado);

    expect(await lista(depois)).toEqual({ todos: ['dora'], ultimo: 'dora' });
    await decide('ana', depois, aprovar);
  });

  it('duas trocas, com pedido em cada parcela: os três na lista', async () => {
    const titulo = await umaParcela();
    await pede('ana', titulo);
    const segunda = await trocar('dora', titulo);
    await pede('bruno', segunda);
    const terceira = await trocar('dora', segunda);

    const id = await pede('carla', terceira);

    expect(await lista(id)).toEqual({ todos: ['ana', 'bruno', 'carla'], ultimo: 'carla' });
    await naoDecide('ana', id);
  });

  it('duas trocas sem pedido no meio: quem pediu na primeira segue na lista', async () => {
    const titulo = await umaParcela();
    await pede('ana', titulo);
    const terceira = await trocar('dora', await trocar('dora', titulo));

    expect(await lista(await pede('bruno', terceira))).toEqual({ todos: ['ana', 'bruno'], ultimo: 'bruno' });
  });

  it('D77 j: decidido na P2 e trocada de novo, o impedimento da P1 volta', async () => {
    const titulo = await umaParcela();
    await pede('ana', titulo);
    const segunda = await trocar('dora', titulo);
    await decide('carla', await pede('bruno', segunda));
    const terceira = await trocar('dora', segunda);

    const id = await pede('carla', terceira);

    expect(await lista(id)).toEqual({ todos: ['ana', 'carla'], ultimo: 'carla' });
  });
});

describe('Duas parcelas', () => {
  /** Dora edita o parcelamento; com `id`, a parcela continua. */
  async function reparcelar(titulo: TituloDaCena, ...parcelas: readonly object[]): Promise<TituloDaCena> {
    const { tituloId: id, versao } = titulo;
    const justificativa = 'Fornecedor juntou as parcelas';
    const parcelamento = manual(...parcelas);
    const corpo = { versao, parcelamento, justificativa, confirmarDuplicidade: true };
    return emVigor(tituloDe(statusDe(await editar(app, gente.dora.sessao, { id, corpo }), 200)));
  }

  it('a parcela de Ana é absorvida pela outra: Ana não decide o pedido da que ficou', async () => {
    const titulo = await duasParcelas();
    await pede('ana', titulo);
    const absorvida = await reparcelar(titulo, parcela(reais(200_000n), EM_DIA, titulo.parcelas[1]));
    expect(absorvida.parcelas).toEqual([titulo.parcelas[1]]);

    const id = await pede('bruno', absorvida);

    expect(await lista(id)).toEqual({ todos: ['ana', 'bruno'], ultimo: 'bruno' });
    await naoDecide('ana', id);
  });

  it('D77 j: a parcela de Ana continua no título, com o valor menor: Ana decide o pedido da outra', async () => {
    const titulo = await duasParcelas();
    await pede('ana', titulo);
    const [primeira, segunda] = titulo.parcelas;
    const reduzido = await reparcelar(
      titulo,
      parcela(reais(50_000n), EM_DIA, primeira),
      parcela(reais(150_000n), EM_DIA, segunda),
    );
    const daOutra = { ...reduzido, parcelas: [segunda ?? ''] };

    const id = await pede('bruno', daOutra);

    expect(await lista(id)).toEqual({ todos: ['bruno'], ultimo: 'bruno' });
    await decide('ana', id, aprovar);
  });

  it('as duas trocadas, com pedido em cada uma: cada nova parcela herda as duas pessoas', async () => {
    const titulo = await duasParcelas();
    await pede('ana', titulo);
    await pede('bruno', titulo, 1);
    const trocado = await trocar('dora', titulo);

    for (const indice of [0, 1]) {
      const id = await pede('carla', trocado, indice);
      expect(await lista(id)).toEqual({ todos: ['ana', 'bruno', 'carla'], ultimo: 'carla' });
    }
  });
});
