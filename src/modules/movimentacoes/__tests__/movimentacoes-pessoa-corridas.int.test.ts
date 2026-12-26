// S6.F3 · baixa, estorno e troca de pessoa do mesmo título ao mesmo tempo (D87): a pessoa gravada é a do
// título no momento da baixa. As esperas são por trava.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Cena, novaCena } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { baixarVarias, corpoDaMultipla } from '../../baixas/__tests__/apoio-da-baixa-multipla.js';
import { incoerenciasNa, pedirEstorno } from '../../baixas/__tests__/apoio-do-estorno.js';
import { pagando } from '../../baixas/__tests__/apoio-do-lote.js';
import {
  novoTitulo,
  pagar,
  pagarOk,
  type TituloDaCena,
} from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { type Comando, emOrdem } from '../../titulos/__tests__/apoio-de-corridas.js';
import { outraPessoa, pedirTroca, pessoaDoTitulo, pessoasNoLivro } from './apoio-da-pessoa.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Para quem chega à conta, já com o título travado. */
const naConta = ({ contaId }: Cena): Comando => [
  'select 1 from contas_financeiras where id = $1 for update',
  [contaId],
];
const noTitulo = ({ tituloId }: TituloDaCena): Comando => [
  'select 1 from titulos where id = $1 for update',
  [tituloId],
];

const resultado = (resposta: Response): unknown =>
  resposta.status < 400 ? resposta.status : [resposta.status, erroDe(resposta).codigo];

/** O mesmo título, lido `quantas` escritas depois. */
const maisNovo = (titulo: TituloDaCena, quantas = 1): TituloDaCena => ({
  ...titulo,
  versao: titulo.versao + quantas,
});

const TIPOS = [
  ['pagar', true],
  ['receber', false],
] as const;

describe('a baixa e a troca de pessoa no mesmo título (D87)', () => {
  const pagarTudo = async (cena: Cena, titulo: TituloDaCena): Promise<Response> =>
    pagar(cena, { titulo, corpo: { valorPago: '1000.00' } });
  const trocar = async (cena: Cena, titulo: TituloDaCena, pessoaId: string): Promise<Response> =>
    pedirTroca(cena, { ...titulo, pessoaId });

  it.each(TIPOS)('%s: a baixa na frente grava A, e a troca é recusada', async (tipo, aprovado) => {
    const cena = await novaCena(app);
    const nova = await outraPessoa(cena);
    const casos = [
      [0, [409, 'estado_alterado']],
      [1, [422, 'titulo_com_baixas']],
    ] as const;
    for (const [lidaDepois, recusa] of casos) {
      const titulo = await novoTitulo(cena, { tipo, aprovado });
      const respostas = await emOrdem(
        naConta(cena),
        async () => pagar(cena, { titulo, corpo: { valorPago: '600.00' } }),
        async () => trocar(cena, maisNovo(titulo, lidaDepois), nova),
      );
      expect(respostas.map(resultado)).toEqual([201, recusa]);
      expect(await pessoaDoTitulo(titulo.tituloId)).toBe(cena.pessoaId);
    }
    expect(await pessoasNoLivro(cena)).toEqual([cena.pessoaId, cena.pessoaId]);
  });

  it.each(TIPOS)('%s: a troca na frente, e a baixa que esperou grava B', async (tipo, aprovado) => {
    const cena = await novaCena(app);
    // Uma pessoa por título: os dois são iguais e seriam possível duplicidade.
    const [nova, deOutro] = [await outraPessoa(cena), await outraPessoa(cena)];
    const [lido, desatualizado] = [
      await novoTitulo(cena, { tipo, aprovado }),
      await novoTitulo(cena, { tipo, aprovado }),
    ];
    const comTrocaNaFrente = async (
      titulo: TituloDaCena,
      { para, baixado }: { readonly para: string; readonly baixado: TituloDaCena },
    ): Promise<unknown[]> => {
      const respostas = await emOrdem(
        noTitulo(titulo),
        async () => trocar(cena, titulo, para),
        async () => pagarTudo(cena, baixado),
      );
      return respostas.map(resultado);
    };
    expect(await comTrocaNaFrente(lido, { para: nova, baixado: maisNovo(lido) })).toEqual([200, 201]);
    const semReler = { para: deOutro, baixado: desatualizado };
    expect(await comTrocaNaFrente(desatualizado, semReler)).toEqual([200, [409, 'estado_alterado']]);
    expect(await pessoasNoLivro(cena)).toEqual([nova]);
  });

  it('o estorno na frente guarda A, e a troca que esperou passa', async () => {
    const cena = await novaCena(app);
    const nova = await outraPessoa(cena);
    const titulo = await novoTitulo(cena);
    const { baixa } = await pagarOk(cena, titulo, { valorPago: '1000.00' });
    const respostas = await emOrdem(
      naConta(cena),
      async () => pedirEstorno(cena, { id: baixa.id }),
      async () => trocar(cena, maisNovo(titulo, 2), nova),
    );
    expect(respostas.map(resultado)).toEqual([201, 200]);
    expect(await pessoasNoLivro(cena)).toEqual([cena.pessoaId, cena.pessoaId]);
    expect(await pessoaDoTitulo(titulo.tituloId)).toBe(nova);
  });

  it('a múltipla que esperou a troca de um dos títulos vê as duas pessoas e não grava', async () => {
    const cena = await novaCena(app);
    const nova = await outraPessoa(cena);
    const [um, outro] = [await novoTitulo(cena), await novoTitulo(cena)];
    const itens = [pagando(um, 0, [30_000n]), pagando(maisNovo(outro), 0, [20_000n])];
    const respostas = await emOrdem(
      noTitulo(outro),
      async () => trocar(cena, outro, nova),
      async () => baixarVarias(cena, corpoDaMultipla(cena, itens)),
    );
    expect(respostas.map(resultado)).toEqual([200, [422, 'baixa_multipla_pessoas_diferentes']]);
    expect(await pessoasNoLivro(cena)).toEqual([]);
  });

  it('tudo solto: nenhum 500, e a pessoa de cada baixa é a do título dela', async () => {
    const cena = await novaCena(app);
    const titulos = [await novoTitulo(cena), await novoTitulo(cena), await novoTitulo(cena)];
    const novas = [await outraPessoa(cena), await outraPessoa(cena), await outraPessoa(cena)];
    const respostas = await Promise.all(
      titulos.flatMap((titulo, i) => [
        trocar(cena, titulo, novas[i] ?? ''),
        pagarTudo(cena, titulo),
        pagarTudo(cena, maisNovo(titulo)),
      ]),
    );
    expect(respostas.filter(({ status }) => status >= 500).map(resultado)).toEqual([]);
    const aceitas = respostas.map(({ status }) => status === 201);
    const pagos = titulos.filter((_, i) => aceitas.slice(i * 3, i * 3 + 3).includes(true));
    const dosTitulos = await Promise.all(pagos.map(async ({ tituloId }) => pessoaDoTitulo(tituloId)));
    expect(pagos).not.toEqual([]);
    expect((await pessoasNoLivro(cena)).sort()).toEqual(dosTitulos.sort());
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });
});
