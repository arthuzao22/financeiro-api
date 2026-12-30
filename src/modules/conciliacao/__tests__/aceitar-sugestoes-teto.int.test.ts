// S7.7c · 25 linhas `alta` com 1.000 candidatas cada uma: as de uma página do GET cabem num pedido; juntas, passam de
// `MAXIMO_DE_REGISTROS`, e as que não couberam vêm em `detalhes.pares`, nunca aceitas nem esquecidas.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { MAXIMO_DE_REGISTROS } from '../../../domain/conciliacao/limites-das-sugestoes.js';
import { comoDonoEmTransacao, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Cena, novaCenaDeConciliacao, pagina, tudo } from './apoio-das-sugestoes.js';
import { aceitar, aceitasDe, aceiteRecusado, altasDe } from './apoio-do-aceite.js';
import { apagarTitulosDiretos, carregar, novaLinha, novaMovimentacao, vezes } from './carga-direta.js';

const VALORES = 25;
const PARCELAS_POR_VALOR = 999;
/** As parcelas, a movimentação e a própria linha. */
const REGISTROS_POR_LINHA = PARCELAS_POR_VALOR + 2;
const app = novaApp();
let cena: Cena;

beforeAll(async () => {
  cena = await novaCenaDeConciliacao(app);
  const { empresa, pessoaId, usuarioId } = cena;
  const doValor = (i: number): { centavos: number; data: string } => ({
    centavos: -(10_000 + i),
    data: '2026-11-10',
  });
  await carregar(cena, {
    linhas: vezes(VALORES, (i) => novaLinha(doValor(i))),
    movimentacoes: vezes(VALORES, (i) => novaMovimentacao(doValor(i))),
  });
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    // Vencem três dias depois: a movimentação do dia abre folga sobre elas.
    await x.query(
      `with t as (insert into titulos (id, organizacao_id, tipo, status, pessoa_id, descricao, competencia,
                                       valor_total, criado_por)
                  select gen_random_uuid(), $1, 'pagar', 'aberto', $2, 'Mensalidade ' || g, '2026-11-01',
                         (10000 + v) / 100.0, $3
                    from generate_series(0, ${String(VALORES - 1)}) v,
                         generate_series(1, ${String(PARCELAS_POR_VALOR)}) g
                  returning id, valor_total)
       insert into parcelas (id, organizacao_id, titulo_id, numero, valor, vencimento, status)
       select gen_random_uuid(), $1, id, 1, valor_total, date '2026-11-13', 'aberta' from t`,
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

it('o lote de duas páginas diz quais não couberam; o de uma página passa inteiro', async () => {
  const cabem = Math.floor(MAXIMO_DE_REGISTROS / REGISTROS_POR_LINHA);
  const todos = altasDe((await tudo(cena, 100)).itens);
  expect(todos).toHaveLength(VALORES);
  expect(await aceiteRecusado(cena, todos)).toEqual({
    status: 422,
    codigo: 'sugestao_mudou',
    detalhes: { pares: todos.slice(cabem) },
  });
  const daPrimeira = altasDe((await pagina(cena, { limite: 100 })).dados);
  expect(daPrimeira).toHaveLength(cabem);
  // Em qualquer ordem: o que cabe depende da soma.
  expect(aceitasDe(await aceitar(cena, [...daPrimeira].reverse()))).toHaveLength(cabem);
  expect(aceitasDe(await aceitar(cena, todos.slice(cabem)))).toHaveLength(VALORES - cabem);
}, 60_000);
