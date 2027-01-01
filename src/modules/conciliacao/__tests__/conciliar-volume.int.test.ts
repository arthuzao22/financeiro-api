// S7.7a a S7.9c · contar os pendentes, listar o extrato, conciliar 500 com 500 e desfazer, aceitar 100 sugestões, criar pela linha,
// estornar e desfazer uma importação de 10.000 linhas numa conta com 200.000 linhas e 200.000 movimentações, metade
// conciliada, e 50.000 parcelas, com a estatística do Postgres de antes de tudo isso entrar. O limite é folgado:
// pega plano que explode com o volume, não máquina lenta.
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { situacaoDe } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { centavosEm, pedirEstorno } from '../../baixas/__tests__/apoio-do-estorno.js';
import { ver } from '../../extratos/__tests__/apoio-das-importacoes.js';
import {
  avulsa,
  type Conciliada,
  conciliar,
  conciliarOk,
  desfazerConciliacao,
  desfazerImportacao,
  desfazerOk,
  importacaoDa,
  linhas,
  pedirDesfazer,
  resumo,
} from './apoio-da-conciliacao.js';
import { linhasDe } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import { criadaDe, criarPelaLinha } from './apoio-da-criacao.js';
import { linhasDoExtrato } from './apoio-da-listagem.js';
import { baixaEm } from './apoio-das-contas-pendentes.js';
import { type Cena, emDezembro, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';
import { aceitar, aceitasDe } from './apoio-do-aceite.js';
import { pendentesDe, pendentesNoLivroDe } from './apoio-dos-pendentes.js';
import {
  apagarTitulosDiretos,
  carregar,
  encherDeParcelas,
  novaLinha,
  novaMovimentacao,
  vezes,
} from './carga-direta.js';

const VOLUME = 200_000;
const PARCELAS = 50_000;
const IMPORTADAS = 10_000;
const POR_LADO = 500;
const PARES = 100;
/** Sozinho, nenhuma passa de 2 s. */
const LIMITE_MS = 5_000;
const TABELAS = [
  'extrato_linhas',
  'movimentacoes',
  'conciliacoes',
  'conciliacao_itens',
  'importacoes_extrato',
  'titulos',
  'parcelas',
];
const app = novaApp();
let cena: Cena;

/** As pares, conciliadas entre si. */
async function encher({ empresa, contaId, usuarioId, pessoaId }: Cena): Promise<void> {
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    await x.query(
      `create temp table volume on commit drop as
       select g, gen_random_uuid() as linha, gen_random_uuid() as mov, date '2026-01-01' + g % 340 as dia,
              (g % 700 + 1) / 100.0 as valor from generate_series(1, ${String(VOLUME)}) g`,
    );
    await x.query(
      `insert into extrato_linhas (id, organizacao_id, conta_id, importacao_id, posicao, data, valor, descricao,
                                   impressao_digital, ocorrencia)
       select linha, $1, $2::uuid, gen_random_uuid(), 1, dia, -valor, 'PIX',
              encode(sha256(convert_to($2::uuid::text || g, 'UTF8')), 'hex'), 1 from volume`,
      [empresa, contaId],
    );
    await x.query(
      `insert into movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao,
                                  origem, chave_idempotencia, criado_por)
       select mov, $1, $2, dia, valor, 'saida', 'tarifa', 'Tarifa', 'manual', 'conciliar ' || g, $3 from volume`,
      [empresa, contaId, usuarioId],
    );
    await x.query(
      `with c as (insert into conciliacoes (id, organizacao_id, conta_id, status, criada_por)
                  values (gen_random_uuid(), $1, $2, 'ativa', $3) returning id)
       insert into conciliacao_itens (id, organizacao_id, conciliacao_id, conta_id, extrato_linha_id,
                                      movimentacao_id, ativo)
       select gen_random_uuid(), $1, c.id, $2, i.linha, i.mov, true
         from c, volume v
        cross join lateral (values (v.linha, null::uuid), (null::uuid, v.mov)) i(linha, mov)
        where v.g % 2 = 0`,
      [empresa, contaId, usuarioId],
    );
    await encherDeParcelas(x, { empresa, pessoaId, usuarioId }, PARCELAS);
  });
}

/** O livro gravado direto não tem classificação nem fecha com o saldo: nada disto pode ficar para os outros. */
async function limpar({ empresa }: Cena): Promise<void> {
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    for (const tabela of [
      'conciliacao_itens',
      'conciliacoes',
      'extrato_linhas',
      'importacao_linhas',
      'importacoes_extrato',
      'movimentacao_classificacoes',
      'movimentacoes',
    ]) {
      await x.query(`delete from ${tabela} where organizacao_id = $1`, [empresa]);
    }
    await x.query('update contas_financeiras set saldo_atual = saldo_inicial where organizacao_id = $1', [
      empresa,
    ]);
  });
}

async function medir<T>(nome: string, acao: () => Promise<T>): Promise<T> {
  const inicio = performance.now();
  const resultado = await acao();
  const levou = performance.now() - inicio;
  process.stdout.write(`${nome}: ${levou.toFixed(0)} ms\n`);
  expect(levou, nome).toBeLessThan(LIMITE_MS);
  return resultado;
}

beforeAll(async () => {
  for (const tabela of TABELAS) await dono.query(`alter table ${tabela} set (autovacuum_enabled = false)`);
  cena = await novaCenaDeConciliacao(app);
  await conciliarOk(cena, { linhas: await linhas(cena, -1n), movs: [await avulsa(cena, -1n)] });
  // Com baixas de outra empresa na estatística, o banco conhece títulos e parcelas, mas não os desta.
  const outra = await novaCenaDeConciliacao(app);
  for (const centavos of [500n, 700n, 900n]) await baixaEm(outra, { centavos, data: emDezembro(15) });
  await dono.query(`analyze ${TABELAS.join(', ')}`);
  await encher(cena);
  // A carga ainda indo para o disco faria a primeira leitura esperar por ela, e não pela consulta.
  await dono.query('checkpoint');
}, 120_000);

afterAll(async () => {
  await limpar(cena);
  await apagarTitulosDiretos();
  for (const tabela of TABELAS) await dono.query(`alter table ${tabela} reset (autovacuum_enabled)`);
  await dono.query(`analyze ${TABELAS.join(', ')}`);
  await encerrarTudo();
  await encerrarPools();
}, 60_000);

async function conciliarQuinhentas(estatistica: string): Promise<Conciliada> {
  const valores = vezes(POR_LADO, (i) => -BigInt(i + 1));
  const doExtrato = await linhas(cena, ...valores);
  const movimentacoes = valores.map((centavos) => novaMovimentacao({ centavos: Number(centavos) }));
  await carregar(cena, { movimentacoes });
  const lados = { linhas: doExtrato, movs: movimentacoes.map(({ id }) => id) };
  const criada = await medir(`500 + 500, ${estatistica}`, async () => conciliarOk(cena, lados));
  const itens = 2 * POR_LADO;
  expect(await situacaoDe(criada.id)).toEqual({ status: 'ativa', itens, ativos: itens });
  const repetida = await medir('a mesma outra vez', async () => conciliar(cena, lados));
  expect(resumo(repetida)).toBe('409 linha_ja_conciliada');
  return criada;
}

/** S7.8b: a conciliação inteira de volta; a segunda vez só lê. */
async function desfazerQuinhentas(estatistica: string): Promise<void> {
  const { id, linhaIds, movimentacaoIds, total } = await conciliarQuinhentas(estatistica);
  const saldo = await centavosEm(cena.contaId);
  const presa = await contaPresaDurante(async () => {
    const desfeita = await medir(`desfazer 500 + 500, ${estatistica}`, async () => desfazerOk(cena, id));
    expect(desfeita).toMatchObject({ status: 'desfeita', total });
    expect([...desfeita.linhaIds].sort()).toEqual([...linhaIds].sort());
    expect([...desfeita.movimentacaoIds].sort()).toEqual([...movimentacaoIds].sort());
  });
  process.stdout.write(`conta travada: ${presa.toFixed(0)} ms\n`);
  expect(await situacaoDe(id)).toEqual({ status: 'desfeita', itens: 2 * POR_LADO, ativos: 0 });
  expect(await centavosEm(cena.contaId)).toBe(saldo);
  const repetida = await medir('desfazer outra vez', async () => pedirDesfazer(cena, id));
  expect(resumo(repetida)).toBe('409 transicao_invalida');
}

/** Quanto tempo a conta ficou travada enquanto `acao` corria, olhando sem esperar. */
async function contaPresaDurante(acao: () => Promise<unknown>): Promise<number> {
  const andamento = { acabou: false };
  const corrida = acao().finally(() => {
    andamento.acabou = true;
  });
  let presa = 0;
  let antes = performance.now();
  while (!andamento.acabou) {
    const { rowCount } = await dono.query(
      'select 1 from contas_financeiras where id = $1 for key share skip locked',
      [cena.contaId],
    );
    const agora = performance.now();
    if (rowCount === 0) presa += agora - antes;
    antes = agora;
  }
  await corrida;
  return presa;
}

/** S7.7c: valores que só o par tem, um a cada três dias, entre os 1.700 lançamentos de cada janela. */
async function aceitarCem(estatistica: string): Promise<void> {
  const pares = vezes(PARES, (i) => {
    const data = new Date(Date.UTC(2026, 0, 2 + 3 * i)).toISOString().slice(0, 10);
    const dados = { data, centavos: -(50_000 + i) };
    return { linha: novaLinha(dados), movimentacao: novaMovimentacao(dados) };
  });
  await carregar(cena, {
    linhas: pares.map(({ linha }) => linha),
    movimentacoes: pares.map(({ movimentacao }) => movimentacao),
  });
  const pedido = pares.map(({ linha, movimentacao }) => ({
    linhaId: linha.id,
    movimentacaoId: movimentacao.id,
  }));
  const presa = await contaPresaDurante(async () => {
    const resposta = await medir(`aceitar 100, ${estatistica}`, async () => aceitar(cena, pedido));
    expect(aceitasDe(resposta)).toHaveLength(PARES);
  });
  process.stdout.write(`conta travada: ${presa.toFixed(0)} ms\n`);
  expect(presa).toBeLessThan(LIMITE_MS);
}

async function estornarNaContaCheia(): Promise<void> {
  const id = await avulsa(cena, -3n);
  const criada = await conciliarOk(cena, { linhas: await linhas(cena, -3n), movs: [id] });
  const recusado = await medir('estorno recusado', async () => pedirEstorno(cena, { id }));
  expect(resumo(recusado)).toBe('422 movimentacao_conciliada');
  await desfazerConciliacao(cena, criada.id);
  expect(resumo(await medir('estorno', async () => pedirEstorno(cena, { id })))).toBe('201');
}

/** S7.7b: livre, e outra vez depois de desfeita, quando a movimentação que ficou no livro é procurada. */
async function criarNaContaCheia(): Promise<void> {
  const [linha = ''] = await linhas(cena, -4n);
  const criada = await medir('criar pela linha', async () => criarPelaLinha(cena, linha));
  const { conciliacao } = criadaDe(criada);
  await desfazerConciliacao(cena, conciliacao.id);
  const repetida = await medir('criar pela linha já lançada', async () => criarPelaLinha(cena, linha));
  expect(resumo(repetida)).toBe('409 linha_ja_lancada');
}

async function desfazerGrande(): Promise<void> {
  const doExtrato = await linhas(cena, ...vezes(IMPORTADAS, () => -2n));
  const ultima = doExtrato.at(-1) ?? '';
  const criada = await conciliarOk(cena, { linhas: [ultima], movs: [await avulsa(cena, -2n)] });
  const recusada = await medir('desfazer recusado', async () => desfazerImportacao(cena, ultima));
  expect(resumo(recusada)).toBe('422 importacao_com_conciliacao');
  await desfazerConciliacao(cena, criada.id);
  const { id } = await importacaoDa(ultima);
  expect((await medir('ver a importação', async () => ver(cena, id))).status).toBe(200);
  const desfeita = await medir('desfazer', async () => desfazerImportacao(cena, ultima));
  expect(desfeita.body).toMatchObject({ dados: { linhasAnuladas: IMPORTADAS } });
}

/** S7.9b: uma página de cada situação, que cruza a conta inteira, e uma sem filtro. */
async function listarContaCheia(): Promise<void> {
  const limite = 50;
  for (const situacao of ['pendente', 'conciliada']) {
    const linhas = await medir(`GET /extratos ${situacao}`, async () =>
      linhasDoExtrato(cena, { situacao, limite }),
    );
    expect(linhas.map((linha) => linha.situacao)).toEqual(vezes(limite, () => situacao));
  }
  const todas = await medir('GET /extratos sem filtro', async () => linhasDoExtrato(cena, { limite }));
  expect(new Set(todas.map(({ situacao }) => situacao))).toEqual(new Set(['pendente', 'conciliada']));
}

/**
 * S7.9c: as duas contagens e o filtro, que leem a empresa inteira. Duas vezes: a primeira, logo depois da carga ou do
 * `analyze`, é a mais lenta. Devolve `[linhas, movimentações]` pendentes.
 */
async function contarContaCheia(estatistica: string): Promise<[number, number]> {
  const limite = 50;
  const filtro = { situacaoConciliacao: 'pendente', limite };
  for (const vez of ['1ª', '2ª']) {
    const quando = `${estatistica}, ${vez}`;
    const doLivro = await medir(`GET /movimentacoes pendente, ${quando}`, async () => linhasDe(cena, filtro));
    expect(doLivro.map((l) => l.situacaoConciliacao)).toEqual(vezes(limite, () => 'pendente'));
    await medir(`GET /movimentacoes pendente da conta, ${quando}`, async () =>
      linhasDe(cena, { ...filtro, contaId: cena.contaId }),
    );
    await medir(`GET /conciliacao/pendentes, ${quando}`, async () => pendentesDe(cena));
    await medir(`GET /conciliacao/pendentes/livro, ${quando}`, async () => pendentesNoLivroDe(cena));
  }
  const { linhasPendentes } = await pendentesDe(cena);
  const { movimentacoesPendentes } = await pendentesNoLivroDe(cena);
  return [linhasPendentes, movimentacoesPendentes];
}

it('com a estatística velha', async () => {
  expect(await contarContaCheia('velha')).toEqual([VOLUME / 2, VOLUME / 2]);
  await listarContaCheia();
  await desfazerQuinhentas('velha');
  await aceitarCem('velha');
  await criarNaContaCheia();
  await estornarNaContaCheia();
  await desfazerGrande();
}, 120_000);

it('com a estatística certa', async () => {
  // As duas rodadas passam, juntas, das 30 escritas por minuto: outra app, com o limite zerado.
  cena = { ...cena, app: novaApp() };
  await dono.query(`analyze ${TABELAS.join(', ')}`);
  for (const quantas of await contarContaCheia('certa')) expect(quantas).toBeGreaterThanOrEqual(VOLUME / 2);
  await desfazerQuinhentas('certa');
  await aceitarCem('certa');
  await criarNaContaCheia();
  await estornarNaContaCheia();
  await desfazerGrande();
}, 120_000);
