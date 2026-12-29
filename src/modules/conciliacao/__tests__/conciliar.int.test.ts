// S7.7a · POST /conciliacao pela rota: o que concilia (cenários 1 a 5, 8 e 10 a 19 das regras, em centavos).
import { afterAll, beforeEach, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { situacaoDe } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { ajuste, lancarOk, transferirOk } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { baixarOk } from '../../baixas/__tests__/apoio-da-baixa-multipla.js';
import { estornarOk } from '../../baixas/__tests__/apoio-do-estorno.js';
import {
  auditoriasDaConciliacao,
  avulsa,
  avulsas,
  conciliarOk,
  desfazerConciliacao,
  linhas,
  recusada,
  retratoDa,
} from './apoio-da-conciliacao.js';
import {
  type Cena,
  decimal,
  emDezembro,
  noExtrato,
  novaCenaDeConciliacao,
  novaParcela,
  pagamento,
} from './apoio-das-sugestoes.js';

const app = novaApp();
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

it('1: 1:1 com um pagamento; nada muda no livro, na conta nem no título, e há uma auditoria', async () => {
  const [linha = ''] = await linhas(cena, -100_000n);
  const pago = await pagamento(cena, 100_000n);
  const antes = await retratoDa(cena);
  const criada = await conciliarOk(cena, { linhas: [linha], movs: [pago] });
  expect(criada).toEqual({
    id: criada.id,
    contaId: cena.contaId,
    status: 'ativa',
    versao: 1,
    linhaIds: [linha],
    movimentacaoIds: [pago],
    total: '-1000.00',
    acoesPermitidas: ['desfazer'],
  });
  expect(await situacaoDe(criada.id)).toEqual({ status: 'ativa', itens: 2, ativos: 2 });
  const { rows } = await dono.query('select versao, criada_por from conciliacoes where id = $1', [criada.id]);
  expect(rows).toEqual([{ versao: 1, criada_por: cena.usuarioId }]);

  const { empresa } = await retratoDa(cena);
  expect(empresa).toEqual({ ...antes.empresa, auditorias: Number(antes.empresa.auditorias) + 1 });
  expect(await auditoriasDaConciliacao(cena.empresa)).toEqual([
    {
      acao: 'conciliacao.conciliar',
      id: criada.id,
      usuario: cena.usuarioId,
      antes: null,
      depois: {
        contaId: cena.contaId,
        linhaIds: [linha],
        movimentacaoIds: [pago],
        total: '-1000.00',
        extrato: { entradas: '0.00', saidas: '1000.00' },
        livro: { entradas: '0.00', saidas: '1000.00' },
      },
    },
  ]);
});

it.each([
  { caso: '2: 1:N', doExtrato: [-30_000n], doLivro: [-10_000n, -20_000n], total: -30_000n },
  { caso: '3: N:1', doExtrato: [-40_000n, -60_000n], doLivro: [-100_000n], total: -100_000n },
  { caso: '4: N:N', doExtrato: [-15_000n, -25_000n], doLivro: [-10_000n, -30_000n], total: -40_000n },
  { caso: '5: líquido', doExtrato: [9_710n], doLivro: [10_000n, -290n], total: 9_710n },
])('$caso', async ({ doExtrato, doLivro, total }) => {
  const lados = { linhas: await linhas(cena, ...doExtrato), movs: await avulsas(cena, ...doLivro) };
  const criada = await conciliarOk(cena, lados);
  expect(criada.total).toBe(decimal(total));
  expect([criada.linhaIds, criada.movimentacaoIds]).toEqual([lados.linhas, lados.movs]);
});

it('7 e 8: a tarifa que falta recusa; lançada, concilia com as duas', async () => {
  const doExtrato = await linhas(cena, -101_290n);
  const pago = await avulsa(cena, -100_000n);
  expect(await recusada(cena, { linhas: doExtrato, movs: [pago] })).toMatchObject({
    codigo: 'conciliacao_soma_diferente',
    detalhes: { diferenca: '-12.90' },
  });
  await conciliarOk(cena, { linhas: doExtrato, movs: [pago, await avulsa(cena, -1_290n)] });
});

it('10 e 11: pagamento devolvido, junto ou em duas conciliações', async () => {
  for (const juntos of [true, false]) {
    const [saiu = '', voltou = ''] = await linhas(cena, -100_000n, 100_000n);
    const original = await pagamento(cena, 100_000n);
    const estorno = (await estornarOk(cena, original)).estorno.id;
    if (juntos) {
      const criada = await conciliarOk(cena, { linhas: [saiu, voltou], movs: [original, estorno] });
      expect(criada.total).toBe('0.00');
      continue;
    }
    await conciliarOk(cena, { linhas: [saiu], movs: [original] });
    await conciliarOk(cena, { linhas: [voltou], movs: [estorno] });
  }
});

it('12: a original já estornada concilia sozinha', async () => {
  const original = await avulsa(cena, -100_000n);
  await estornarOk(cena, original);
  await conciliarOk(cena, { linhas: await linhas(cena, -100_000n), movs: [original] });
});

it('13: soma zero com valores diferentes concilia, e a auditoria mostra os dois lados', async () => {
  const doExtrato = await linhas(cena, -5_000_000n, 5_000_000n);
  const criada = await conciliarOk(cena, { linhas: doExtrato, movs: await avulsas(cena, -1_000n, 1_000n) });
  expect(criada.total).toBe('0.00');
  expect(await auditoriasDaConciliacao(cena.empresa)).toMatchObject([
    {
      depois: {
        total: '0.00',
        extrato: { entradas: '50000.00', saidas: '50000.00' },
        livro: { entradas: '10.00', saidas: '10.00' },
      },
    },
  ]);
});

it('14: o ajuste de saldo concilia à mão, e o estorno dele também (D91)', async () => {
  const { id } = await lancarOk(cena, ajuste(cena, { sentido: 'entrada', valor: '3.50' }));
  const [entrou = '', saiu = ''] = await linhas(cena, 350n, -350n);
  const estorno = (await estornarOk(cena, id)).estorno.id;
  await conciliarOk(cena, { linhas: [entrou], movs: [id] });
  await conciliarOk(cena, { linhas: [saiu], movs: [estorno] });
});

it('15 e 16: cada perna da transferência concilia só na conta dela', async () => {
  const { contaId, outraContaId } = cena;
  const { saida, entrada } = await transferirOk(cena, { valor: '5000.00', dataEfetiva: emDezembro(11) });
  const [emA = ''] = await linhas(cena, 500_000n);
  const [emB = ''] = await noExtrato(cena, [{ centavos: 500_000n, dia: 14 }], outraContaId);
  expect(await recusada(cena, { linhas: [emA], movs: [entrada.id] })).toEqual({
    status: 422,
    codigo: 'movimentacao_inexistente',
    detalhes: { movimentacaoIds: [entrada.id] },
  });
  expect(await recusada(cena, { linhas: [emB], movs: [entrada.id] })).toEqual({
    status: 422,
    codigo: 'extrato_linha_inexistente',
    detalhes: { linhaIds: [emB] },
  });
  const criada = await conciliarOk(cena, { linhas: [emB], movs: [entrada.id], contaId: outraContaId });
  expect(criada.contaId).toBe(outraContaId);
  const { rows } = await dono.query('select conta_id from conciliacao_itens where movimentacao_id = $1', [
    saida.id,
  ]);
  expect([rows, contaId]).toEqual([[], cena.contaId]);
});

it('17: 18 dias entre a linha e a movimentação não impedem', async () => {
  const [linha = ''] = await noExtrato(cena, [{ centavos: -7_700n, dia: 20 }]);
  await conciliarOk(cena, { linhas: [linha], movs: [await avulsa(cena, -7_700n, 2)] });
});

it('18: a baixa de três parcelas é uma movimentação só', async () => {
  const titulos = [];
  for (const centavos of [20_000n, 30_000n, 40_000n]) {
    titulos.push({ centavos, ...(await novaParcela(cena, { tipo: 'pagar', centavos, dia: 10 })) });
  }
  const pagamentos = titulos.map(({ tituloId, parcelas, versao, centavos }) => ({
    titulo: tituloId,
    parcela: parcelas[0] ?? '',
    principal: centavos,
    versao,
  }));
  const { baixa } = await baixarOk(cena, pagamentos);
  const criada = await conciliarOk(cena, { linhas: await linhas(cena, -90_000n), movs: [baixa.id] });
  expect(criada.total).toBe('-900.00');
});

it('19: 500 linhas de um centavo com uma movimentação', async () => {
  const doExtrato = await linhas(cena, ...Array.from({ length: 500 }, () => -1n));
  const criada = await conciliarOk(cena, { linhas: doExtrato, movs: [await avulsa(cena, -500n)] });
  expect(await situacaoDe(criada.id)).toEqual({ status: 'ativa', itens: 501, ativos: 501 });
});

it('28: RN-19, desfeita a conciliação, os mesmos conciliam de novo, com outro id', async () => {
  const lados = { linhas: await linhas(cena, -8_800n), movs: await avulsas(cena, -8_800n) };
  const primeira = await conciliarOk(cena, lados);
  await desfazerConciliacao(cena, primeira.id);
  const segunda = await conciliarOk(cena, lados);
  expect(segunda.id).not.toBe(primeira.id);
  expect(await situacaoDe(primeira.id)).toEqual({ status: 'desfeita', itens: 2, ativos: 0 });
});
