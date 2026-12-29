// S7.4 · 10.000 linhas confirmadas e desfeitas pela rota (D100), com as tabelas pequenas e depois com 200.000
// linhas. O limite é folgado: pega custo que explode com o volume, não máquina lenta.
import { afterAll, expect, it } from 'vitest';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import {
  type Bancada,
  type Cena,
  confirmarOk,
  desfazerOk,
  encerrarBancadas,
  importar,
  novaBancada,
  novaCena,
  ofx,
} from './apoio-das-importacoes.js';

const VOLUME = 10_000;
const TABELA_GRANDE = 200_000;
const LIMITE_MS = 30_000;

afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

const arquivoGrande = (): string =>
  ofx(
    Array.from({ length: VOLUME }, (_, i) => ({ valor: -1n, fitid: `V${String(i)}`, memo: `L${String(i)}` })),
  );

/** Uma empresa a cada vez: o limite de escritas é por pessoa. */
async function confirmarPequenas(bancada: Bancada): Promise<void> {
  const cena = await novaCena(bancada);
  for (let i = 0; i < 12; i++) {
    const linhas = ['A', 'B'].map((nome) => ({ valor: 5n, memo: `${nome} ${String(i)}` }));
    await confirmarOk(cena, await importar(cena, ofx(linhas)));
  }
}

/** O pool devolve a conexão que ficou livre: a mesma, já com o plano de tabela pequena guardado. */
async function aquecer(bancada: Bancada): Promise<void> {
  await confirmarPequenas(bancada);
  await dono.query('analyze importacoes_extrato, importacao_linhas, extrato_linhas');
  await confirmarPequenas(bancada);
}

/** Mais linhas na prévia e no extrato da importação, direto pelo dono: só o volume importa. */
async function encher(cena: Cena): Promise<void> {
  const id = await importar(cena, ofx([{ valor: 7n, memo: 'SEMENTE' }]));
  await confirmarOk(cena, id);
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    await x.query(
      `with novas as (
         insert into importacao_linhas (id, organizacao_id, importacao_id, posicao, situacao, data, valor,
                                        descricao, impressao_digital, ocorrencia)
         select gen_random_uuid(), $1, $2::uuid, g + 1, 'nova', date '2026-01-01' + g % 340, -g / 100.0, 'PIX',
                encode(sha256(convert_to($2::uuid::text || g, 'UTF8')), 'hex'), 1
           from generate_series(1, $4::int) g returning *)
       insert into extrato_linhas (id, organizacao_id, conta_id, importacao_id, posicao, data, valor, descricao,
                                   impressao_digital, ocorrencia)
       select id, organizacao_id, $3::uuid, importacao_id, posicao, data, valor, descricao, impressao_digital,
              ocorrencia from novas`,
      [cena.organizacaoId, id, cena.contaId, TABELA_GRANDE],
    );
  });
  await dono.query('analyze importacoes_extrato, importacao_linhas, extrato_linhas');
}

async function cronometrar(acao: () => Promise<unknown>): Promise<number> {
  const inicio = performance.now();
  await acao();
  return performance.now() - inicio;
}

async function somaDe(id: string): Promise<unknown> {
  const { rows } = await dono.query(
    `select count(*)::int as linhas, sum(valor)::text as total, count(anulada_em)::int as anuladas
       from extrato_linhas where importacao_id = $1`,
    [id],
  );
  return rows[0];
}

async function confirmarEDesfazer(cena: Cena): Promise<number[]> {
  const id = await importar(cena, arquivoGrande());
  const confirmar = await cronometrar(async () => confirmarOk(cena, id));
  expect(await somaDe(id)).toEqual({ linhas: VOLUME, total: '-100.00', anuladas: 0 });
  const desfazer = await cronometrar(async () => {
    expect((await desfazerOk(cena, id)).linhasAnuladas).toBe(VOLUME);
  });
  expect(await somaDe(id)).toEqual({ linhas: VOLUME, total: '-100.00', anuladas: VOLUME });
  return [confirmar, desfazer];
}

it('D100: 10.000 linhas entram e saem dentro do prazo, com a tabela pequena e com a grande', async () => {
  const bancada = novaBancada();
  await aquecer(bancada);
  const cena = await novaCena(bancada);
  const pequena = await confirmarEDesfazer(cena);
  const outra = await novaCena(novaBancada());
  await encher(outra);
  const grande = await confirmarEDesfazer(outra);
  // Medido: confirmar em 0,9 e 1,3 s; desfazer em 0,3 e 0,5 s.
  for (const tempo of [...pequena, ...grande]) expect(tempo).toBeLessThan(LIMITE_MS);
}, 180_000);
