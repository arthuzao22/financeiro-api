// S7.9b (QA) · GET /movimentacoes com conciliacaoId e origem: combinam com E com os outros filtros e com o cursor.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { ler, linhasDe, paginaDe, recusaDa } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import { avulsa, conciliarOk, desfazerOk, linhas } from './apoio-da-conciliacao.js';
import { criarOk } from './apoio-da-criacao.js';
import { type Cena, noExtrato, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';

const app = novaApp();
let cena: Cena;
let conciliacaoId: string;
/** Na conciliação, da mais nova para a mais antiga: criada pela linha (dia 12), rendimento (11) e tarifa (10). */
let pelaLinha: string;
let rendimento: string;
let tarifa: string;
/** Fora dela: uma tarifa igual, solta, e outra criada pela linha, na própria conciliação. */
let solta: string;
let outraPelaLinha: string;
let desfeitaId: string;

beforeAll(async () => {
  cena = await novaCenaDeConciliacao(app);
  const [l1 = '', l2 = ''] = await noExtrato(cena, [
    { centavos: -700n, dia: 12 },
    { centavos: 200n, dia: 10 },
  ]);
  const criada = await criarOk(cena, l1);
  pelaLinha = criada.movimentacao.id;
  desfeitaId = criada.conciliacao.id;
  await desfazerOk(cena, desfeitaId);
  rendimento = await avulsa(cena, 500n, 11);
  tarifa = await avulsa(cena, -300n, 10);
  solta = await avulsa(cena, -300n, 10);
  ({ id: conciliacaoId } = await conciliarOk(cena, {
    linhas: [l1, l2],
    movs: [pelaLinha, rendimento, tarifa],
  }));
  const [l3 = ''] = await linhas(cena, -900n);
  outraPelaLinha = (await criarOk(cena, l3)).movimentacao.id;
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const ids = async (consulta: object): Promise<string[]> =>
  (await linhasDe(cena, consulta)).map(({ id }) => id);

it('conciliacaoId com cada outro filtro: só o que passa nos dois', async () => {
  const casos: readonly (readonly [object, readonly string[]])[] = [
    [{}, [pelaLinha, rendimento, tarifa]],
    [{ tipo: 'tarifa' }, [pelaLinha, tarifa]],
    [{ tipo: 'rendimento' }, [rendimento]],
    [{ tipo: 'transferencia' }, []],
    [{ sentido: 'entrada' }, [rendimento]],
    [{ contaId: cena.contaId }, [pelaLinha, rendimento, tarifa]],
    [{ contaId: cena.outraContaId }, []],
    [{ origem: 'conciliacao' }, [pelaLinha]],
    [{ origem: 'manual' }, [rendimento, tarifa]],
    [{ origem: 'provedor' }, []],
    [{ origem: 'manual', tipo: 'tarifa' }, [tarifa]],
    [{ inicio: '2026-12-11' }, [pelaLinha, rendimento]],
    [{ fim: '2026-12-10', origem: 'conciliacao' }, []],
  ];
  for (const [filtros, esperados] of casos) {
    expect(await ids({ conciliacaoId, ...filtros }), JSON.stringify(filtros)).toEqual(esperados);
  }
});

it('sem conciliacaoId, origem separa o livro inteiro', async () => {
  expect((await ids({ origem: 'conciliacao' })).sort()).toEqual([pelaLinha, outraPelaLinha].sort());
  expect((await ids({ origem: 'manual' })).sort()).toEqual([rendimento, tarifa, solta].sort());
  expect(await ids({ origem: 'conciliacao', inicio: '2026-12-11' })).toEqual([pelaLinha]);
});

it('com cursor: uma por página, sem passar das da conciliação', async () => {
  const lidas: string[][] = [];
  let cursor: string | null = null;
  do {
    const consulta = { conciliacaoId, limite: 1, ...(cursor !== null && { cursor }) };
    const { dados, meta } = await paginaDe(cena, consulta);
    lidas.push(dados.map(({ id }) => id));
    cursor = meta.proximoCursor;
  } while (cursor !== null && lidas.length < 10);
  expect(lidas).toEqual([[pelaLinha], [rendimento], [tarifa]]);
  const { meta } = await paginaDe(cena, { conciliacaoId, tipo: 'tarifa', limite: 1 });
  expect(await ids({ conciliacaoId, tipo: 'tarifa', cursor: meta.proximoCursor })).toEqual([tarifa]);
});

it('a desfeita não traz nada, nem as movimentações que hoje estão em outra', async () => {
  expect(await ids({ conciliacaoId: desfeitaId })).toEqual([]);
  expect(await ids({ conciliacaoId: desfeitaId, origem: 'conciliacao' })).toEqual([]);
});

it('400: id fora do formato e origem desconhecida', async () => {
  for (const consulta of [{ conciliacaoId: '1' }, { conciliacaoId: '' }, { origem: 'extrato' }]) {
    const resposta = await ler(cena, { caminho: '/movimentacoes', consulta });
    expect(recusaDa(resposta), JSON.stringify(consulta)).toBe('400 validacao');
  }
});
