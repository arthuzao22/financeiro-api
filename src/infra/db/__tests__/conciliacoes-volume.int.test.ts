// S7.2b · migration 09b conciliacoes: 10.000 linhas com 1.000 movimentações numa conciliação só. O limite é o
// do próprio Postgres (statement_timeout), folgado: pega custo que explode com o volume, não máquina lenta.
import { afterAll, expect, it } from 'vitest';
import { dono, encerrarPools, type Executor } from './cenario-de-cadastros.js';
import {
  abrir,
  confirmando,
  desfazendo,
  type Escrita,
  mudar,
  naSessao,
  PRONTA,
} from './cenario-de-extratos.js';
import {
  conciliando,
  criarEmpresaDeConciliacoes,
  desfazendoConciliacao,
  type EmpresaDeConciliacoes,
  parConciliado,
  situacaoDe,
} from './cenario-de-conciliacoes.js';
import { recusaCom } from './cenario-do-livro.js';

const LINHAS = 10_000;
const TARIFAS = LINHAS / 10;
const ITENS = LINHAS + TARIFAS;
const TEMPO_DO_TESTE_MS = 180_000;

afterAll(async () => {
  await encerrarPools();
});

const comLimite =
  <T>(escrever: (x: Executor) => Promise<T>) =>
  async (x: Executor): Promise<T> => {
    await x.query(`set local statement_timeout = '30s'`);
    return escrever(x);
  };

async function importarMuitas(e: EmpresaDeConciliacoes): Promise<string> {
  const id = await naSessao(e, async (x) => {
    const nova = await abrir(e, x);
    await x.query(
      `insert into importacao_linhas (id, organizacao_id, importacao_id, posicao, situacao, data, valor,
                                      descricao, impressao_digital, ocorrencia)
       select gen_random_uuid(), $1, $2, g, 'nova', date '2026-01-01' + g % 300, -g / 100.0, 'PIX ' || g,
              encode(sha256(convert_to('linha ' || g, 'UTF8')), 'hex'), 1
         from generate_series(1, $3::int) g`,
      [e.organizacaoId, nova, LINHAS],
    );
    await mudar(nova, { ...PRONTA, novas: LINHAS }, x);
    return nova;
  });
  await naSessao(e, async (x) => {
    await x.query(`set local plan_cache_mode = 'force_custom_plan'`);
    await confirmando(e, id)(x);
  });
  return id;
}

/** Cada tarifa paga dez linhas seguidas: a de número g soma (g-1)*10+1 até g*10 centavos. */
const lancarMuitas =
  (e: EmpresaDeConciliacoes): Escrita =>
  async (x) => {
    await x.query(`set local plan_cache_mode = 'force_custom_plan'`);
    await x.query(
      `with livro as (
         insert into movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao,
                                    origem, chave_idempotencia, criado_por)
         select gen_random_uuid(), $1, $2, date '2026-01-01' + g % 300, (100 * g - 45) / 100.0, 'saida', 'tarifa', 'Tarifa',
                'manual', 'volume ' || g, $3
           from generate_series(1, $4::int) g
         returning id, valor)
       insert into movimentacao_classificacoes (id, organizacao_id, movimentacao_id, componente, categoria_id,
                                                valor)
       select gen_random_uuid(), $1, id, 'valor', $5, valor from livro`,
      [e.organizacaoId, e.contaId, e.usuarioId, TARIFAS, e.categoriaId],
    );
  };

/**
 * O pior caso: a mesma conexão (o pool devolve a que ficou livre) concilia antes com as tabelas pequenas e já
 * analisadas, e sem conciliacao_itens_planejar guardaria o plano das FKs que lê a tabela inteira a cada item.
 */
async function aquecer(): Promise<void> {
  const pequena = await criarEmpresaDeConciliacoes();
  const conciliarPares = async (): Promise<void> => {
    for (let i = 0; i < 12; i++) await parConciliado(pequena);
  };
  await conciliarPares();
  await dono.query('analyze extrato_linhas, movimentacoes, conciliacoes, conciliacao_itens');
  await conciliarPares();
}

async function idsDe(tabela: string, e: EmpresaDeConciliacoes): Promise<string[]> {
  const { rows } = await dono.query<{ id: string }>(`select id from ${tabela} where conta_id = $1`, [
    e.contaId,
  ]);
  return rows.map(({ id }) => id);
}

it(
  '10.000 linhas e 1.000 movimentações: concilia, recusa desfazer a importação e desfaz',
  async () => {
    const e = await criarEmpresaDeConciliacoes();
    await aquecer();
    const importacaoId = await importarMuitas(e);
    await naSessao(e, lancarMuitas(e));
    const lados = {
      linhas: await idsDe('extrato_linhas', e),
      movimentacoes: await idsDe('movimentacoes', e),
    };

    const id = await naSessao(e, comLimite(conciliando(e, lados)));
    expect(await situacaoDe(id)).toEqual({ status: 'ativa', itens: ITENS, ativos: ITENS });
    const recusa = recusaCom('42501', 'linha conciliada não se anula');
    await expect(naSessao(e, comLimite(desfazendo(e, importacaoId)))).rejects.toMatchObject(recusa);
    await naSessao(e, comLimite(desfazendoConciliacao(e, id)));
    expect(await situacaoDe(id)).toMatchObject({ status: 'desfeita', ativos: 0 });
  },
  TEMPO_DO_TESTE_MS,
);

it('os itens são planejados a cada comando só na própria transação', async () => {
  const e = await criarEmpresaDeConciliacoes();
  const modo = async (x: Executor): Promise<{ pid: number; modo: string } | undefined> => {
    const { rows } = await x.query<{ pid: number; modo: string }>(
      `select pg_backend_pid() as pid, current_setting('plan_cache_mode') as modo`,
    );
    return rows[0];
  };
  const par = await parConciliado(e);
  await naSessao(e, desfazendoConciliacao(e, par.id));
  const lados = { linhas: par.linhas, movimentacoes: [par.movimentacaoId] };
  const durante = await naSessao(e, async (x) => {
    await conciliando(e, lados)(x);
    return modo(x);
  });
  expect(durante).toMatchObject({ modo: 'force_custom_plan' });
  expect(await naSessao(e, modo)).toEqual({ ...durante, modo: 'auto' });
});
