// S7.6 · 40 valores com 1.000 parcelas cada, em 10 dias: a página lê os detalhes só do que cabe no teto de
// candidatas, avança sempre e termina, sem pular nem repetir linha, e com o mesmo resultado em qualquer limite.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comoDonoEmTransacao, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { MAXIMO_DE_REGISTROS } from '../../../domain/conciliacao/limites-das-sugestoes.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Cena, type Item, novaCenaDeConciliacao, pagina } from './apoio-das-sugestoes.js';
import { apagarTitulosDiretos, carregar, novaLinha, vezes } from './carga-direta.js';
import { dataDe, diaDe } from './referencia-das-sugestoes.js';

const VALORES = 40;
const PARCELAS_POR_VALOR = 1_000;
const DIAS = 10;
const REGISTROS_POR_LINHA = PARCELAS_POR_VALOR + 1;
const app = novaApp();
let cena: Cena;

beforeAll(async () => {
  cena = await novaCenaDeConciliacao(app);
  const { empresa, pessoaId, usuarioId } = cena;
  await carregar(cena, {
    linhas: vezes(VALORES, (i) =>
      novaLinha({ centavos: -(10_000 + i), data: dataDe(diaDe('2026-11-01') + (i % DIAS)) }),
    ),
  });
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    await x.query(
      `with t as (insert into titulos (id, organizacao_id, tipo, status, pessoa_id, descricao, competencia,
                                       valor_total, criado_por)
                  select gen_random_uuid(), $1, 'pagar', 'aberto', $2, 'Mensalidade ' || g, '2026-12-01',
                         (10000 + v) / 100.0, $3
                    from generate_series(0, ${String(VALORES - 1)}) v,
                         generate_series(1, ${String(PARCELAS_POR_VALOR)}) g
                  returning id, valor_total, (valor_total * 100)::int - 10000 as v)
       insert into parcelas (id, organizacao_id, titulo_id, numero, valor, vencimento, status)
       select gen_random_uuid(), $1, id, 1, valor_total, date '2026-11-01' + v % ${String(DIAS)}, 'aberta' from t`,
      [empresa, pessoaId, usuarioId],
    );
    await x.query('analyze titulos, parcelas');
  });
}, 120_000);

afterAll(async () => {
  await apagarTitulosDiretos();
  await encerrarTudo();
  await encerrarPools();
}, 60_000);

async function percorrer(limite: number): Promise<{ readonly itens: Item[]; readonly tamanhos: number[] }> {
  const itens: Item[] = [];
  const tamanhos: number[] = [];
  let cursor: string | null = null;
  do {
    const inicio = performance.now();
    const lida = await pagina(cena, { limite, ...(cursor !== null && { cursor }) });
    const pico = Math.round(process.resourceUsage().maxRSS / 1024);
    process.stdout.write(`teto ${String(limite)}: ${String(Math.round(performance.now() - inicio))} ms, `);
    process.stdout.write(`${String(lida.dados.length)} linhas, pico ${String(pico)} MB\n`);
    itens.push(...lida.dados);
    tamanhos.push(lida.dados.length);
    cursor = lida.meta.proximoCursor;
  } while (cursor !== null && tamanhos.length < VALORES);
  return { itens, tamanhos };
}

describe('teto de candidatas por página', () => {
  it('limites 40 e 7: páginas que avançam e terminam, com o mesmo resultado', async () => {
    const { itens, tamanhos } = await percorrer(VALORES);
    const cabem = Math.floor(MAXIMO_DE_REGISTROS / REGISTROS_POR_LINHA);
    const cheias = Math.floor(VALORES / cabem);
    expect(tamanhos).toEqual([...vezes(cheias, () => cabem), VALORES - cheias * cabem]);
    expect(new Set(itens.map(({ linha }) => linha.id)).size).toBe(VALORES);
    const posicoes = itens.map(({ linha }) => `${linha.data} ${linha.id}`);
    expect(posicoes).toEqual([...posicoes].sort().reverse());
    expect(itens.every((i) => !i.candidatasDemais && i.sugestoes.length === 5)).toBe(true);
    expect((await percorrer(7)).itens).toEqual(itens);
  }, 120_000);
});
