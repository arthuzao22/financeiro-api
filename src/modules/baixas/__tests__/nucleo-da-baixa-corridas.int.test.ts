// S6.6b · corridas do núcleo: lotes cruzados e lote contra baixa simples. Nenhuma pode dar impasse (40P01),
// pagar duas vezes nem deixar título pela metade. As esperas são por trava.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools, esperarQuemEspera } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Comando, comPausa, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import { loteNaCena, pagando } from './apoio-do-lote.js';
import { recusadosEm, recusaDe } from './apoio-do-nucleo.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  movimentacoesNa,
  novoTitulo,
  pagar,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const naConta = ({ contaId }: CenaDePagamento): Comando => [
  'select 1 from contas_financeiras where id = $1 for update',
  [contaId],
];

const PASSOU = ['passou'];
const ALTERADO = 'estado_alterado';

/** `passou`, os códigos dos itens recusados ou o do pedido. Impasse e defeito sobem. */
async function lote(
  cena: CenaDePagamento,
  titulos: readonly TituloDaCena[],
  chave?: string,
): Promise<string[]> {
  const itens = titulos.map((titulo) => pagando(titulo, 0, [100_000n, { multa: 100n }]));
  const erro = await recusaDe(loteNaCena(cena, itens, chave === undefined ? {} : { chave }));
  if (erro === null) return PASSOU;
  const recusados = recusadosEm(erro).map(({ codigo }) => String(codigo));
  return recusados.length > 0 ? recusados : [erro.codigo];
}

const resultadoDe = (resposta: Response): string[] =>
  resposta.status === 201 ? PASSOU : [erroDe(resposta).codigo];

const simples = async (cena: CenaDePagamento, titulo: TituloDaCena): Promise<string[]> =>
  resultadoDe(await pagar(cena, { titulo, corpo: { valorPago: '1001.00', multa: '1.00' } }));

type Acao = () => Promise<string[]>;

/** `primeira` para na conta, já com os títulos dela; `segunda` espera por ela; depois, solta. */
async function emOrdem(cena: CenaDePagamento, primeira: Acao, segunda: Acao): Promise<string[][]> {
  return comPausa([naConta(cena)], async ({ pid, soltar }) => {
    const naFrente = primeira();
    const pidDaPrimeira = await quemEspera(pid);
    const atras = segunda();
    await esperarQuemEspera(pidDaPrimeira);
    await soltar();
    return Promise.all([naFrente, atras]);
  });
}

async function versoesDos(titulos: readonly TituloDaCena[]): Promise<unknown[]> {
  const { rows } = await dono.query<{ status: string; versao: number }>(
    'select status, versao from titulos where id = any($1::uuid[])',
    [titulos.map(({ tituloId }) => tituloId)],
  );
  return rows.map(({ status, versao }) => `${status} ${String(versao)}`);
}

describe('24: lotes cruzados', () => {
  it('[T1, T2] × [T2, T1], nas duas ordens → o primeiro passa e o outro sai por versão', async () => {
    const cena = await cenaDePagamento({}, app);
    for (const inverter of [false, true]) {
      const titulos = [await novoTitulo(cena), await novoTitulo(cena)];
      const [ida, volta] = inverter ? [titulos.toReversed(), titulos] : [titulos, titulos.toReversed()];
      const resultados = await emOrdem(
        cena,
        async () => lote(cena, ida),
        async () => lote(cena, volta),
      );
      expect(resultados).toEqual([PASSOU, [ALTERADO, ALTERADO]]);
      expect(await versoesDos(titulos)).toEqual(['liquidado 3', 'liquidado 3']);
    }
    expect(await saldoDe(cena.contaId)).toBe('5996.00');
    expect(await movimentacoesNa(cena.empresa)).toBe(2);
  });

  it('todos soltos, seis lotes sobre os mesmos quatro títulos → um só passa', async () => {
    const cena = await cenaDePagamento({}, app);
    const [a, b, c, d] = [
      await novoTitulo(cena),
      await novoTitulo(cena),
      await novoTitulo(cena),
      await novoTitulo(cena),
    ];
    const ordens = [
      [a, b, c, d],
      [d, c, b, a],
      [b, d, a, c],
      [c, a, d, b],
      [d, a, b, c],
      [b, a, d, c],
    ];
    const resultados = await Promise.all(ordens.map(async (ordem) => lote(cena, ordem)));
    expect(resultados.filter((resultado) => resultado === PASSOU)).toHaveLength(1);
    const recusados = resultados.filter((resultado) => resultado !== PASSOU);
    expect(new Set(recusados.flat())).toEqual(new Set([ALTERADO]));
    expect(await saldoDe(cena.contaId)).toBe('5996.00');
  });
});

describe('lote contra a baixa simples', () => {
  it.each([0, 1])('o título %i nas duas ordens de chegada → a primeira passa', async (indice) => {
    const cena = await cenaDePagamento({}, app);
    const comLoteAntes = [await novoTitulo(cena), await novoTitulo(cena)];
    const disputado = comLoteAntes[indice] ?? (await novoTitulo(cena));
    const primeiro = await emOrdem(
      cena,
      async () => lote(cena, comLoteAntes),
      async () => simples(cena, disputado),
    );
    expect(primeiro).toEqual([PASSOU, [ALTERADO]]);
    const comSimplesAntes = [await novoTitulo(cena), await novoTitulo(cena)];
    const outro = comSimplesAntes[indice] ?? disputado;
    const depois = await emOrdem(
      cena,
      async () => simples(cena, outro),
      async () => lote(cena, comSimplesAntes),
    );
    expect(depois).toEqual([PASSOU, [ALTERADO]]);
    expect(await saldoDe(cena.contaId)).toBe('6997.00');
  });

  it('tudo solto: dois lotes cruzados e as simples → cada título é pago no máximo uma vez', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulos = [await novoTitulo(cena), await novoTitulo(cena)];
    const resultados = await Promise.all([
      lote(cena, titulos),
      lote(cena, titulos.toReversed()),
      ...titulos.map(async (titulo) => simples(cena, titulo)),
    ]);
    expect(new Set(resultados.flat())).toEqual(new Set([...PASSOU, ALTERADO]));
    const { rows } = await dono.query<{ vezes: number }>(
      `select count(*)::int as vezes from movimentacao_alocacoes where organizacao_id = $1
        group by parcela_id`,
      [cena.empresa],
    );
    expect(rows.every(({ vezes }) => vezes === 1)).toBe(true);
    expect(await saldoDe(cena.contaId)).toBe(rows.length === 2 ? '7998.00' : '8999.00');
  });
});

describe('a mesma chave ao mesmo tempo', () => {
  it('os mesmos títulos em outra ordem → a segunda espera e recebe a mesma baixa', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulos = [await novoTitulo(cena), await novoTitulo(cena)];
    const resultados = await emOrdem(
      cena,
      async () => lote(cena, titulos, 'lote-0001'),
      async () => lote(cena, titulos.toReversed(), 'lote-0001'),
    );
    expect(resultados).toEqual([PASSOU, PASSOU]);
    expect(await movimentacoesNa(cena.empresa)).toBe(1);
  });
});
