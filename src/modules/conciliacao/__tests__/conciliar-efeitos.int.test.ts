// S7.7a (QA) · o que conciliar deixa como estava, conteúdo por conteúdo; o que some e volta nas sugestões da S7.6; a
// linha que veio em dois arquivos; e a outra conta e a outra empresa, com e sem o RLS. Dinheiro em centavos.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { mudarConta } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import type { Banco } from '../../../infra/db/banco.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { ajuste, lancarOk, transferirOk } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { estornarOk, pedirEstorno } from '../../baixas/__tests__/apoio-do-estorno.js';
import { novoTitulo, pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import {
  type Bancada,
  confirmarOk,
  desfazerOk,
  encerrarBancadas,
  importar,
  novaBancada,
  ofx,
} from '../../extratos/__tests__/apoio-das-importacoes.js';
import {
  avulsa,
  avulsas,
  conciliar,
  conciliarOk,
  desfazerConciliacao,
  desfazerImportacao,
  linhas,
  recusada,
  recusadoSemGravar,
  resumo,
} from './apoio-da-conciliacao.js';
import {
  type Cena,
  noExtrato,
  novaCenaDeConciliacao,
  novaParcela,
  pagamento,
  sugeridas,
  tudo,
} from './apoio-das-sugestoes.js';
import { novaAppSemRls } from './app-sem-rls.js';

let bancada: Bancada;
let cena: Cena;

beforeAll(() => {
  bancada = novaBancada();
});
beforeEach(async () => {
  cena = await novaCenaDeConciliacao(bancada.app);
});
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

const INTOCADAS = [
  'titulos',
  'titulo_rateios',
  'parcelas',
  'contas_financeiras',
  'movimentacoes',
  'movimentacao_alocacoes',
  'movimentacao_classificacoes',
  'extrato_linhas',
  'importacoes_extrato',
  'importacao_linhas',
  'eventos_outbox',
];

/** Todas as colunas de tudo que conciliar não pode mudar. */
async function conteudoDa(empresa: string): Promise<Record<string, unknown[]>> {
  const lido: Record<string, unknown[]> = {};
  for (const tabela of INTOCADAS) {
    const { rows } = await dono.query<{ linha: unknown }>(
      `select to_jsonb(t) as linha from ${tabela} t where organizacao_id = $1 order by to_jsonb(t)::text`,
      [empresa],
    );
    lido[tabela] = rows.map(({ linha }) => linha);
  }
  return lido;
}

it('RN-19: conciliar e desfazer não mudam uma coluna de saldo, livro, título, parcela nem extrato', async () => {
  const titulo = await novoTitulo(cena);
  const pago = { contaId: cena.contaId, valorPago: '1020.00', multa: '20.00', dataEfetiva: '2026-12-11' };
  const { baixa } = await pagarOk(cena, titulo, pago);
  const parcial = await novoTitulo(cena);
  const resto = { contaId: cena.contaId, valorPago: '300.00', dataEfetiva: '2026-12-11' };
  const { baixa: daParcial } = await pagarOk(cena, parcial, resto);
  const { saida } = await transferirOk(cena);
  const { id: doAjuste } = await lancarOk(cena, ajuste(cena, { sentido: 'entrada', valor: '3.50' }));
  const movs = [baixa.id, daParcial.id, saida.id, doAjuste, await avulsa(cena, -1_290n)];
  const doExtrato = await linhas(cena, -102_000n, -30_000n, -150_000n, 350n, -1_290n);

  const antes = await conteudoDa(cena.empresa);
  expect(Object.entries(antes).filter(([, lidas]) => lidas.length === 0)).toEqual([]);
  const { id, total } = await conciliarOk(cena, { linhas: doExtrato, movs });
  expect(total).toBe('-2829.40');
  expect(await conteudoDa(cena.empresa)).toEqual(antes);
  await desfazerConciliacao(cena, id);
  expect(await conteudoDa(cena.empresa)).toEqual(antes);
});

it('S7.6: a linha e a movimentação conciliadas saem das sugestões; desfeita a conciliação, voltam', async () => {
  const [uma = '', outra = ''] = await linhas(cena, -45_000n, -45_000n);
  const mov = await pagamento(cena, 45_000n);
  const { parcelas } = await novaParcela(cena, { tipo: 'pagar', centavos: 45_000n, dia: 10 });
  const daOutra = async (): Promise<string[]> => (await sugeridas(cena, outra)).map(([id]) => id).sort();
  const naLista = async (): Promise<string[]> =>
    (await tudo(cena, 200)).itens.map(({ linha }) => linha.id).sort();
  const todas = [mov, ...parcelas].sort();
  expect(await daOutra()).toEqual(todas);
  expect(await naLista()).toEqual([uma, outra].sort());

  const { id } = await conciliarOk(cena, { linhas: [uma], movs: [mov] });
  expect(await naLista()).toEqual([outra]);
  expect(await daOutra()).toEqual(parcelas);

  await desfazerConciliacao(cena, id);
  expect(await naLista()).toEqual([uma, outra].sort());
  expect(await daOutra()).toEqual(todas);
});

describe('D97: a mesma linha em dois arquivos', () => {
  const T1 = { valor: -1_000n, fitid: 'T1', memo: 'LUZ' };
  const T2 = { valor: -2_000n, fitid: 'T2', memo: 'GAS' };
  const T3 = { valor: -3_000n, fitid: 'T3', memo: 'AGUA' };

  async function linhaCom(fitid: string): Promise<string> {
    const { rows } = await dono.query<{ id: string }>(
      'select id from extrato_linhas where conta_id = $1 and fitid = $2 and anulada_em is null',
      [cena.contaId, fitid],
    );
    expect(rows).toHaveLength(1);
    return rows[0]?.id ?? '';
  }

  it('só segura a importação que a gravou; desfeitas as duas, o arquivo volta e concilia de novo', async () => {
    await mudarConta(cena.contaId, { banco_codigo: '999', agencia: '0001', conta: '12345-6' }, dono);
    const naBancada = { ...cena, ...bancada };
    const a = await importar(naBancada, ofx([T1, T2]));
    await confirmarOk(naBancada, a);
    const b = await importar(naBancada, ofx([T1, T2, T3]));
    expect((await confirmarOk(naBancada, b)).contadores).toMatchObject({ novas: 1, jaImportadas: 2 });

    const mov = await avulsa(cena, -2_000n);
    const repetida = await linhaCom('T2');
    const { id } = await conciliarOk(cena, { linhas: [repetida], movs: [mov] });
    const recusa = await recusadoSemGravar(cena, async () => desfazerImportacao(cena, repetida));
    expect(recusa).toMatchObject({ status: 422, codigo: 'importacao_com_conciliacao' });
    expect(await desfazerOk(naBancada, b)).toMatchObject({ linhasAnuladas: 1 });

    await desfazerConciliacao(cena, id);
    expect(await desfazerOk(naBancada, a)).toMatchObject({ linhasAnuladas: 2 });
    expect(await recusada(cena, { linhas: [repetida], movs: [mov] })).toMatchObject({
      codigo: 'extrato_linha_anulada',
    });
    await confirmarOk(naBancada, await importar(naBancada, ofx([T1, T2])));
    await conciliarOk(cena, { linhas: [await linhaCom('T2')], movs: [mov] });
  });

  it('uma conciliação com linhas de duas importações segura as duas, e só elas', async () => {
    const [uma = ''] = await linhas(cena, -100n, -9n);
    const [, outra = ''] = await linhas(cena, -8n, -200n, -7n);
    const [livre = ''] = await linhas(cena, -300n);
    const { id } = await conciliarOk(cena, { linhas: [uma, outra], movs: await avulsas(cena, -300n) });
    for (const linha of [uma, outra]) {
      expect(await recusadoSemGravar(cena, async () => desfazerImportacao(cena, linha))).toMatchObject({
        codigo: 'importacao_com_conciliacao',
      });
    }
    expect(resumo(await desfazerImportacao(cena, livre))).toBe('200');
    await desfazerConciliacao(cena, id);
    expect(resumo(await desfazerImportacao(cena, uma))).toBe('200');
    expect(resumo(await desfazerImportacao(cena, outra))).toBe('200');
  });
});

it('desfeita a conciliação, estornar passa, e a original e o estorno conciliam de novo', async () => {
  const mov = await avulsa(cena, -5_500n);
  const [saiu = '', voltou = ''] = await linhas(cena, -5_500n, 5_500n);
  const { id } = await conciliarOk(cena, { linhas: [saiu], movs: [mov] });
  expect(resumo(await pedirEstorno(cena, { id: mov }))).toBe('422 movimentacao_conciliada');
  await desfazerConciliacao(cena, id);
  const { estorno } = await estornarOk(cena, mov);
  await conciliarOk(cena, { linhas: [saiu, voltou], movs: [estorno.id, mov] });
});

describe('com e sem o RLS', () => {
  let semRls: { readonly app: Cena['app']; readonly banco: Banco };
  beforeAll(() => {
    semRls = novaAppSemRls();
  });
  afterAll(async () => {
    await semRls.banco.encerrar();
  });

  it('a linha e a movimentação da outra conta da mesma empresa são inexistentes', async () => {
    const { outraContaId } = cena;
    const { entrada } = await transferirOk(cena, { valor: '10.00' });
    const [daOutra = ''] = await noExtrato(cena, [{ centavos: 1_000n }], outraContaId);
    const [minha = ''] = await linhas(cena, 1_000n);
    const mov = await avulsa(cena, 1_000n);
    for (const alvo of [cena, { ...cena, app: semRls.app }]) {
      expect(await recusada(alvo, { linhas: [daOutra], movs: [mov] })).toEqual({
        status: 422,
        codigo: 'extrato_linha_inexistente',
        detalhes: { linhaIds: [daOutra] },
      });
      expect(await recusada(alvo, { linhas: [minha], movs: [entrada.id] })).toEqual({
        status: 422,
        codigo: 'movimentacao_inexistente',
        detalhes: { movimentacaoIds: [entrada.id] },
      });
    }
  });

  it('RN-01: estornar e desfazer o que é da vizinha, conciliado ou não, é 404 e não conta que está conciliado', async () => {
    const vizinha = await novaCenaDeConciliacao(bancada.app);
    const [linha = ''] = await linhas(vizinha, -1_000n);
    const mov = await avulsa(vizinha, -1_000n);
    await conciliarOk(vizinha, { linhas: [linha], movs: [mov] });
    for (const alvo of [cena, { ...cena, app: semRls.app }]) {
      for (const acao of [
        async () => pedirEstorno(alvo, { id: mov }),
        async () => desfazerImportacao(alvo, linha),
      ]) {
        expect(await recusadoSemGravar(vizinha, acao)).toMatchObject({
          status: 404,
          codigo: 'nao_encontrado',
        });
      }
    }
  });
});

it('Q2: 500 ids por lado passam do 400 (e dos 100 KB do corpo); 501 em qualquer lado, não', async () => {
  const ids = (quantos: number): string[] => Array.from({ length: quantos }, () => randomUUID());
  const status = async (doExtrato: number, doLivro: number): Promise<string> =>
    resumo(await conciliar(cena, { linhas: ids(doExtrato), movs: ids(doLivro) }));
  expect(await status(500, 500)).toBe('422 extrato_linha_inexistente');
  expect(await status(501, 1)).toBe('400 validacao');
  expect(await status(1, 501)).toBe('400 validacao');
});
