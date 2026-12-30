// S7.8b (QA) · conciliar, desfazer e conciliar de novo pela rota: centavos exatos em cada passo, o histórico que
// fica, o estorno que só passa depois de desfazer e as leituras que dependem da situação. Centavos, com sinal.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { situacaoDe } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import { prepararImportacao } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { estornarOk, estornoRecusado, noBanco } from '../../baixas/__tests__/apoio-do-estorno.js';
import { pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { ver } from '../../extratos/__tests__/apoio-das-importacoes.js';
import { acoesNa } from '../../extratos/__tests__/apoio-do-lancamento-solto.js';
import { PreviaSchema } from '../../extratos/openapi/importacoes.respostas.js';
import {
  conciliarOk,
  desfazerImportacao,
  desfazerOk,
  importacaoDa,
  linhas,
  pedirDesfazer,
  recusadoSemGravar,
  resumo,
} from './apoio-da-conciliacao.js';
import { ajustePelaLinha, comRegra, criarOk } from './apoio-da-criacao.js';
import {
  type Cena,
  conciliarPar,
  decimal,
  emDezembro,
  novaCenaDeConciliacao,
  novaParcela,
  pagamento,
  sugeridas,
  tudo,
} from './apoio-das-sugestoes.js';
import { aceitar, aceitasDe } from './apoio-do-aceite.js';
import { fecha, parConciliado, parLivre, SALDO } from './apoio-do-desfazer.js';

const app = novaApp();
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const DESFEITO = { status: 'desfeita', itens: 2, ativos: 0 };

describe('RN-19: ciclos', () => {
  it('13: a linha com uma, com outra e com a primeira de novo; cada desfeita guarda os dela', async () => {
    const { linhaId, movimentacaoId: uma } = await parLivre(cena, -1_290n);
    const { movimentacaoId: outra } = await parLivre(cena, -1_290n);
    const saldo = SALDO - 2_580n;
    const desfeitas: string[] = [];
    for (const mov of [uma, outra, uma]) {
      const { id } = await conciliarOk(cena, { linhas: [linhaId], movs: [mov] });
      await fecha(cena, { saldo, ativas: 1, desfeitas });
      expect(await desfazerOk(cena, id)).toMatchObject({
        id,
        linhaIds: [linhaId],
        movimentacaoIds: [mov],
        total: '-12.90',
      });
      desfeitas.push(id);
      await fecha(cena, { saldo, ativas: 0, desfeitas });
    }
    expect(new Set(desfeitas).size).toBe(3);
    for (const id of desfeitas) expect(await situacaoDe(id)).toEqual(DESFEITO);
  });

  it('uma movimentação com três conciliações desfeitas, uma delas N:N, ainda se estorna uma vez', async () => {
    const { linhaId, movimentacaoId } = await parLivre(cena, -1_290n);
    const [outra = '', parte = '', resto = ''] = await linhas(cena, -1_290n, -1_000n, -290n);
    const desfeitas: string[] = [];
    for (const doExtrato of [[linhaId], [outra], [parte, resto]]) {
      const { id } = await conciliarOk(cena, { linhas: doExtrato, movs: [movimentacaoId] });
      expect(await estornoRecusado(cena, { id: movimentacaoId })).toEqual({
        status: 422,
        codigo: 'movimentacao_conciliada',
        detalhes: { movimentacaoId, contaId: cena.contaId, conciliacaoId: id },
      });
      await desfazerOk(cena, id);
      desfeitas.push(id);
    }
    await fecha(cena, { saldo: SALDO - 1_290n, ativas: 0, desfeitas });
    await estornarOk(cena, movimentacaoId);
    await fecha(cena, { saldo: SALDO, ativas: 0, desfeitas });
  });

  it('11: a baixa só se estorna depois de desfazer; só o estorno reabre o título', async () => {
    const titulo = await novaParcela(cena, { tipo: 'pagar', centavos: 100_001n, dia: 10 });
    const pago = { contaId: cena.contaId, valorPago: '1000.01', dataEfetiva: emDezembro(10) };
    const { baixa } = await pagarOk(cena, titulo, pago);
    const [linhaId = ''] = await linhas(cena, -100_001n);
    const { id } = await conciliarOk(cena, { linhas: [linhaId], movs: [baixa.id] });
    const liquidado = await noBanco(titulo.tituloId);
    expect(liquidado).toMatchObject({ status: 'liquidado', parcelas: ['liquidada 100001'] });
    expect(await estornoRecusado(cena, { id: baixa.id })).toMatchObject({
      codigo: 'movimentacao_conciliada',
    });

    await desfazerOk(cena, id);
    expect(await noBanco(titulo.tituloId)).toEqual(liquidado);
    await fecha(cena, { saldo: SALDO - 100_001n, ativas: 0, desfeitas: [id] });

    await estornarOk(cena, baixa.id);
    expect(await noBanco(titulo.tituloId)).toMatchObject({ status: 'aberto', parcelas: ['aberta 0'] });
    await fecha(cena, { saldo: SALDO, ativas: 0, desfeitas: [id] });
  });

  it('9: do lote de três, só a segunda se desfaz; o saldo não anda', async () => {
    const pares = [
      await parLivre(cena, -100_000n),
      await parLivre(cena, -1_290n),
      await parLivre(cena, 7_750n),
    ];
    const [, segunda] = aceitasDe(await aceitar(cena, pares));
    const saldo = SALDO - 93_540n;
    await fecha(cena, { saldo, ativas: 3, desfeitas: [] });
    const id = segunda?.id ?? '';
    await desfazerOk(cena, id);
    await fecha(cena, { saldo, ativas: 2, desfeitas: [id] });
  });
});

describe('leituras que dependem da situação', () => {
  it('14: a tarifa criada da linha volta como sugestão alta; o ajuste não, mas concilia de novo', async () => {
    const [daTarifa = '', doAjuste = ''] = await linhas(cena, -1_290n, -2_580n);
    const tarifa = await criarOk(cena, daTarifa);
    const ajuste = await criarOk(cena, doAjuste, ajustePelaLinha(cena));
    expect((await tudo(cena, 200)).itens).toEqual([]);
    const desfeitas = [tarifa.conciliacao.id, ajuste.conciliacao.id];
    for (const id of desfeitas) await desfazerOk(cena, id);

    expect(await sugeridas(cena, daTarifa)).toEqual([[tarifa.movimentacao.id, 80, 'alta']]);
    expect(await sugeridas(cena, doAjuste)).toEqual([]);
    await conciliarOk(cena, { linhas: [doAjuste], movs: [ajuste.movimentacao.id] });
    expect((await tudo(cena, 200)).itens.map(({ linha }) => linha.id)).toEqual([daTarifa]);
    await fecha(cena, { saldo: SALDO - 3_870n, ativas: 1, desfeitas });
  });

  it('GET /importacoes/:id: só acoesPermitidas muda, e a manual solta não a segura', async () => {
    const { id, linhaId } = await parConciliado(cena, -1_290n);
    const importacao = (await importacaoDa(linhaId)).id;
    const antes = z.object({ dados: PreviaSchema }).parse((await ver(cena, importacao)).body).dados;
    expect(antes.acoesPermitidas).toEqual([]);
    await desfazerOk(cena, id);
    const depois = z.object({ dados: PreviaSchema }).parse((await ver(cena, importacao)).body).dados;
    expect(depois).toEqual({ ...antes, acoesPermitidas: ['desfazer'] });
    expect(resumo(await desfazerImportacao(cena, linhaId))).toBe('200');
    await fecha(cena, { saldo: SALDO - 1_290n, ativas: 0, desfeitas: [id] });
  });

  it('GET /importacoes/:id: a criada da linha segura a importação até o estorno', async () => {
    const [linhaId = ''] = await linhas(cena, -1_290n);
    const { conciliacao, movimentacao } = await criarOk(cena, linhaId);
    await desfazerOk(cena, conciliacao.id);
    expect(await acoesNa(cena, linhaId)).toEqual([]);
    await estornarOk(cena, movimentacao.id);
    expect(await acoesNa(cena, linhaId)).toEqual(['desfazer']);
  });
});

it('10, D97: outra importação pronta na mesma conta não impede desfazer', async () => {
  const { id } = await parConciliado(cena, -1_290n);
  await prepararImportacao(cena);
  await desfazerOk(cena, id);
  await fecha(cena, { saldo: SALDO - 1_290n, ativas: 0, desfeitas: [id] });
});

it('27 e 28, D90: a tarifa que dispensou aprovação fica livre, sem abrir solicitação', async () => {
  await comRegra(cena, '5000.00');
  const [linhaId = ''] = await linhas(cena, -5_000_000n);
  const { conciliacao, movimentacao } = await criarOk(cena, linhaId);
  await desfazerOk(cena, conciliacao.id);
  const { rows } = await dono.query('select id from solicitacoes_aprovacao where organizacao_id = $1', [
    cena.empresa,
  ]);
  expect(rows).toEqual([]);
  expect(resumo(await desfazerImportacao(cena, linhaId))).toBe('422 importacao_com_lancamento');
  const desfeitas = [conciliacao.id];
  await fecha(cena, { saldo: SALDO - 5_000_000n, ativas: 0, desfeitas });

  // O risco aceito: a linha explica o pagamento verdadeiro, e a tarifa sobra no livro, livre para estornar.
  const vencimento = '2027-06-01';
  const titulo = await novaParcela(cena, {
    tipo: 'pagar',
    centavos: 5_000_000n,
    dia: 10,
    extras: { vencimento },
    aprovado: true,
  });
  const { baixa } = await pagarOk(cena, titulo, {
    contaId: cena.contaId,
    valorPago: decimal(5_000_000n),
    dataEfetiva: emDezembro(10),
  });
  await conciliarOk(cena, { linhas: [linhaId], movs: [baixa.id] });
  await fecha(cena, { saldo: SALDO - 10_000_000n, ativas: 1, desfeitas });
  await estornarOk(cena, movimentacao.id);
  await fecha(cena, { saldo: SALDO - 5_000_000n, ativas: 1, desfeitas });
});

describe('8, RN-18: tudo ou nada', () => {
  it.each(['auditoria_logs', 'eventos_outbox'])('falha ao gravar em %s: continua ativa', async (tabela) => {
    const pago = await pagamento(cena, 1_290n);
    const [linhaId = ''] = await linhas(cena, -1_290n);
    const id = await conciliarPar(cena, linhaId, pago);
    await dono.query(`create function falhar_no_teste() returns trigger language plpgsql as
      $$ begin raise exception 'falha do teste'; end $$`);
    await dono.query(`create trigger falhar_no_teste before insert on ${tabela}
      for each row execute function falhar_no_teste()`);
    try {
      const recusa = await recusadoSemGravar(cena, async () => pedirDesfazer(cena, id));
      expect(recusa).toMatchObject({ status: 500 });
    } finally {
      await dono.query('drop function falhar_no_teste() cascade');
    }
    await fecha(cena, { saldo: SALDO - 1_290n, ativas: 1, desfeitas: [] });
    await desfazerOk(cena, id);
    await fecha(cena, { saldo: SALDO - 1_290n, ativas: 0, desfeitas: [id] });
  });
});
