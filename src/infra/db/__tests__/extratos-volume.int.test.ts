// S7.2a · migration 09 extratos: 10.000 linhas numa confirmação (D100). O limite é o do próprio Postgres
// (statement_timeout), folgado: pega custo que explode com o volume, não máquina lenta.
import { afterAll, expect, it } from 'vitest';
import { dono, encerrarPools, type Executor } from './cenario-de-cadastros.js';
import {
  abrir,
  confirmando,
  criarEmpresaDeExtratos,
  desfazendo,
  type EmpresaDeExtratos,
  type Escrita,
  importar,
  mudar,
  naSessao,
  PRONTA,
} from './cenario-de-extratos.js';

const LINHAS = 10_000;
const TEMPO_DO_TESTE_MS = 180_000;

afterAll(async () => {
  await encerrarPools();
});

const comLimite =
  (escrever: Escrita): Escrita =>
  async (x) => {
    await x.query(`set local statement_timeout = '60s'`);
    return escrever(x);
  };

async function gravarPrevia(e: EmpresaDeExtratos, id: string, x: Executor): Promise<void> {
  await x.query(
    `insert into importacao_linhas (id, organizacao_id, importacao_id, posicao, situacao, data, valor,
                                    descricao, fitid, impressao_digital, ocorrencia)
     select gen_random_uuid(), $1, $2, g, 'nova', date '2026-01-01' + g % 300, -g / 100.0,
            'PIX ENVIADO ' || g, 'F' || g, encode(sha256(convert_to('linha ' || g, 'UTF8')), 'hex'), 1
       from generate_series(1, $3::int) g`,
    [e.organizacaoId, id, LINHAS],
  );
}

/**
 * O pior caso medido: a mesma conexão (o pool devolve a que ficou livre) já confirmou importações pequenas, e
 * a verificação de extrato_linhas_previa_fk guardou o plano de tabela pequena, que relê a prévia a cada linha.
 */
async function aquecer(e: EmpresaDeExtratos): Promise<void> {
  const pequenas = async (): Promise<void> => {
    for (let i = 0; i < 12; i++) await importar(e, [{}, {}], { conta_id: e.outraContaId });
  };
  await pequenas();
  await dono.query('analyze importacoes_extrato, importacao_linhas, extrato_linhas');
  await pequenas();
}

async function somaDe(importacaoId: string): Promise<unknown> {
  const { rows } = await dono.query(
    `select count(*)::int as linhas, sum(valor)::text as total, count(anulada_em)::int as anuladas
       from extrato_linhas where importacao_id = $1`,
    [importacaoId],
  );
  return rows[0];
}

it(
  'D100: 10.000 linhas entram numa confirmação, sem perder centavo, e se desfazem de uma vez',
  async () => {
    const e = await criarEmpresaDeExtratos();
    await aquecer(e);
    const id = await naSessao(e, async (x) => {
      const nova = await abrir(e, x);
      await gravarPrevia(e, nova, x);
      await mudar(nova, { ...PRONTA, novas: LINHAS }, x);
      return nova;
    });
    await naSessao(e, comLimite(confirmando(e, id)));
    const gravado = { linhas: LINHAS, total: '-500050.00' };
    expect(await somaDe(id)).toEqual({ ...gravado, anuladas: 0 });
    await naSessao(e, comLimite(desfazendo(e, id)));
    expect(await somaDe(id)).toEqual({ ...gravado, anuladas: LINHAS });
  },
  TEMPO_DO_TESTE_MS,
);
