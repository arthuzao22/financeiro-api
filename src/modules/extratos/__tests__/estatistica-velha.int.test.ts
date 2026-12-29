// D100 · a conta encheu depois do último ANALYZE: o Postgres espera 1 linha dela e encontra 200.000. Acontecia
// só às vezes, conforme a hora do autoanalyze; aqui é sempre: ele fica desligado e a estatística é tirada antes.
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Lancamento } from '../../../domain/extratos/leitor-de-extrato.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { ExtratoLinhasRepository } from '../repositories/extrato-linhas.repository.js';
import { LinhasDesfeitasRepository } from '../repositories/linhas-desfeitas.repository.js';
import { encherConta, noArquivo } from './apoio-da-conta-grande.js';
import {
  type Cena,
  confirmarOk,
  encerrarBancadas,
  importar,
  novaBancada,
  novaCena,
  ofx,
} from './apoio-das-importacoes.js';

const CONTA_GRANDE = 200_000;
const VOLUME = 10_000;
/** Na falha, o banco cancela a consulta: sem isso ela continuaria rodando depois do teste. */
const LIMITE_DA_CONSULTA = '10s';
const TABELAS = ['importacoes_extrato', 'importacao_linhas', 'extrato_linhas'];

let cena: Cena;
/** Confirmada, com 10.000 linhas; e a de depois, que as repete e foi confirmada sem aceitar nenhuma. */
let primeira: string;
let recusada: string;

const semCodigo = (memo: string): string =>
  ofx(
    Array.from({ length: VOLUME }, (_, i) => ({
      valor: -100_000n - BigInt(i),
      memo: `${memo}${String(i)}`,
    })),
  );

beforeAll(async () => {
  for (const tabela of TABELAS) await dono.query(`alter table ${tabela} set (autovacuum_enabled = false)`);
  // Muitas empresas e contas, sem depender do que os outros arquivos deixaram na tabela.
  await dono.query(`alter table extrato_linhas alter organizacao_id set (n_distinct = 1000000),
                                               alter conta_id set (n_distinct = 1000000)`);
  const outra = await novaCena(novaBancada());
  await confirmarOk(outra, await importar(outra, ofx([{ valor: 1n }, { valor: 2n }])));
  await dono.query(`analyze ${TABELAS.join(', ')}`);
  cena = await novaCena(novaBancada());
  primeira = await importar(cena, semCodigo('A'));
  await confirmarOk(cena, primeira);
  recusada = await importar(cena, semCodigo('B'));
  expect((await confirmarOk(cena, recusada)).contadores).toMatchObject({ possiveisDuplicadas: VOLUME });
  await encherConta(cena, CONTA_GRANDE);
}, 60_000);

afterAll(async () => {
  await dono.query(`alter table extrato_linhas alter organizacao_id reset (n_distinct),
                                               alter conta_id reset (n_distinct)`);
  for (const tabela of TABELAS) await dono.query(`alter table ${tabela} reset (autovacuum_enabled)`);
  await dono.query(`analyze ${TABELAS.join(', ')}`);
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
}, 60_000);

async function comLimite<T>(consultar: (tx: Tx) => Promise<T>): Promise<T> {
  return cena.container.banco.comTenant(
    cena,
    async (tx) => {
      await tx.$queryRaw`select set_config('statement_timeout', ${LIMITE_DA_CONSULTA}, true)`;
      return consultar(tx);
    },
    { timeoutMs: 30_000 },
  );
}

function lancamento(i: number): Lancamento {
  const { valor, data = '', fitid = null, memo = '' } = noArquivo(i);
  return {
    linha: i + 1,
    posicao: i + 1,
    data: DataDeNegocio.deTexto(data.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')),
    valor: Dinheiro.deCentavos(valor),
    descricao: memo,
    documento: null,
    fitid,
    avisos: [],
  };
}

it('gravadasDoArquivo: 10.000 linhas contra a conta de 200.000', async () => {
  const lancamentos = Array.from({ length: VOLUME }, (_, i) => lancamento(i));
  const gravadas = await comLimite(async (tx) =>
    new ExtratoLinhasRepository().gravadasDoArquivo(tx, cena, lancamentos),
  );
  expect(gravadas.length).toBeGreaterThan(VOLUME);
  expect(gravadas.length).toBeLessThan(CONTA_GRANDE);
}, 60_000);

it('D97: aReimportar, com 10.000 possíveis duplicadas recusadas na conta de 200.000', async () => {
  // Sem desfazer antes: a consulta não olha o status, e pela rota a falha não teria como ser cancelada.
  const chave = { id: primeira, organizacaoId: cena.organizacaoId };
  const reimportar = await comLimite(async (tx) => new LinhasDesfeitasRepository().aReimportar(tx, chave));
  expect(reimportar).toMatchObject([{ importacaoId: recusada, linhas: VOLUME }]);
}, 60_000);
