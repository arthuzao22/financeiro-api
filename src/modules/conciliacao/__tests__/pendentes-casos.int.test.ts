// S7.9c (QA) · o que falta conciliar, pela rota: os cenários 6 a 11, 14 e 16 a 23 do parecer, com os números dele. A
// base tem 1005000 centavos na conta A, período de 01/12 a 20/12 e nada pendente. O 24 está em
// `pendentes-acesso` e o 25 em `pendentes-sorteados`.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { mudarConta } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { ajuste, lancarOk, transferirOk } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import {
  centavosEm,
  estornarOk,
  estornoRecusado,
  incoerenciasNa,
} from '../../baixas/__tests__/apoio-do-estorno.js';
import { linhaDe, linhasDe } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import { avulsa, conciliarOk, desfazerImportacao, desfazerOk, resumo } from './apoio-da-conciliacao.js';
import { criarOk } from './apoio-da-criacao.js';
import { idsDoExtrato } from './apoio-da-listagem.js';
import { baixaEm, naConta, situacoesDe } from './apoio-das-contas-pendentes.js';
import { type Cena, emDezembro, noExtrato, pagamento } from './apoio-das-sugestoes.js';
import { lmn, novaBase, pendentesDe, pendentesNoLivroDe, umaLinha } from './apoio-dos-pendentes.js';

let cena: Cena;
const DA_BASE = '2026-12-01 a 2026-12-20';

beforeEach(async () => {
  cena = await novaBase(novaApp());
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Outra conta da empresa, com saldo zero se nada mais vier. */
const novaContaC = async (dados: object = {}): Promise<string> =>
  inserirConta({
    organizacaoId: cena.empresa,
    tipo: 'banco',
    bancoCodigo: '756',
    agencia: '1',
    conta: '44',
    ...dados,
  });

const saldoFecha = async (saldo: bigint): Promise<void> => {
  expect(await centavosEm(cena.contaId)).toBe(saldo);
  expect(await incoerenciasNa(cena.empresa)).toEqual([]);
};

describe('o período do extrato', () => {
  it('cenário 6: o primeiro e o último dia contam; o dia antes e o dia depois, não', async () => {
    const ids: string[] = [];
    for (const data of ['2026-11-30', '2026-12-01', '2026-12-20', '2026-12-21']) {
      ids.push(await baixaEm(cena, { centavos: 1_000n, data }));
    }
    expect(await situacoesDe(cena, ids)).toEqual(['sem_extrato', 'pendente', 'pendente', 'sem_extrato']);
    expect(await lmn(cena)).toBe('L0 M2 N0');
    await saldoFecha(1_001_000n);
  });

  it('cenários 7 e 19: importar 31/12 torna pendente o pagamento de 25/12; desfazer a importação volta', async () => {
    const mov = await pagamento(cena, 100_000n, 25);
    expect(await lmn(cena)).toBe('L0 M0 N0');
    expect(await situacoesDe(cena, [mov])).toEqual(['sem_extrato']);

    const linha = await umaLinha(cena, -700n, 31);
    expect(await lmn(cena)).toBe('L1 M1 N0');
    expect(await situacoesDe(cena, [mov])).toEqual(['pendente']);
    expect((await naConta(cena, cena.contaId)).periodo).toBe('2026-12-01 a 2026-12-31');

    expect(resumo(await desfazerImportacao(cena, linha))).toBe('200');
    expect(await lmn(cena)).toBe('L0 M0 N0');
    expect(await situacoesDe(cena, [mov])).toEqual(['sem_extrato']);
    expect((await naConta(cena, cena.contaId)).periodo).toBe(DA_BASE);
    expect(await idsDoExtrato(cena)).not.toContain(linha);
    expect(await idsDoExtrato(cena, { situacao: 'pendente' })).toEqual([]);
    expect(await idsDoExtrato(cena, { situacao: 'anulada' })).toEqual([linha]);
    await saldoFecha(905_000n);
  });

  it('cenário 20: conta só com importação desfeita não tem período nem pendência', async () => {
    const contaId = await novaContaC();
    const [linha = ''] = await noExtrato(cena, [{ centavos: -700n }], contaId);
    const mov = await baixaEm(cena, { centavos: 700n, data: emDezembro(10), contaId });
    expect(await naConta(cena, contaId)).toMatchObject({ pendentes: 'L1 M1 N0' });

    expect(resumo(await desfazerImportacao(cena, linha))).toBe('200');
    expect(await naConta(cena, contaId)).toEqual({ ativa: true, periodo: null, pendentes: 'L0 M0 N0' });
    expect(await situacoesDe(cena, [mov])).toEqual(['sem_extrato']);
    expect(await lmn(cena)).toBe('L0 M0 N0');
    const naC = { ...cena, contaId };
    expect(await idsDoExtrato(naC)).toEqual([]);
    expect(await idsDoExtrato(naC, { situacao: 'anulada' })).toEqual([linha]);
    expect(await centavosEm(contaId)).toBe(-700n);
  });
});

describe('a transferência: cada perna segue o extrato da conta dela', () => {
  const transferirDia11 = async (): Promise<readonly [string, string]> => {
    const { saida, entrada } = await transferirOk(cena, { valor: '5000.00', dataEfetiva: emDezembro(11) });
    return [saida.id, entrada.id];
  };

  it('cenários 8 e 9: B sem extrato; depois, com a única linha em 14/12, a perna de 11/12 segue fora', async () => {
    const pernas = await transferirDia11();
    expect(await situacoesDe(cena, pernas)).toEqual(['pendente', 'sem_extrato']);
    expect(await naConta(cena, cena.contaId)).toMatchObject({ pendentes: 'L0 M1 N0' });
    expect(await naConta(cena, cena.outraContaId)).toEqual({
      ativa: true,
      periodo: null,
      pendentes: 'L0 M0 N0',
    });

    await noExtrato(cena, [{ centavos: 500_000n, dia: 14 }], cena.outraContaId);
    expect(await naConta(cena, cena.outraContaId)).toEqual({
      ativa: true,
      periodo: '2026-12-14 a 2026-12-14',
      pendentes: 'L1 M0 N0',
    });
    expect(await situacoesDe(cena, pernas)).toEqual(['pendente', 'sem_extrato']);
    expect(await lmn(cena)).toBe('L1 M1 N0');
    expect(await centavosEm(cena.outraContaId)).toBe(10_500_000n);
    await saldoFecha(505_000n);
  });

  it('cenário 23: só a perna de A conciliada tira o `estornar` das duas, e o POST pela B é recusado', async () => {
    const [saida, entrada] = await transferirDia11();
    await noExtrato(cena, [{ centavos: 500_000n, dia: 14 }], cena.outraContaId);
    const linha = await umaLinha(cena, -500_000n, 11);
    const { id: conciliacaoId } = await conciliarOk(cena, { linhas: [linha], movs: [saida] });

    expect(await situacoesDe(cena, [saida, entrada])).toEqual(['conciliada', 'sem_extrato']);
    expect((await linhaDe(cena, saida)).acoesPermitidas).toEqual([]);
    expect((await linhaDe(cena, entrada)).acoesPermitidas).toEqual([]);
    expect(await estornoRecusado(cena, { id: entrada })).toMatchObject({
      status: 422,
      codigo: 'movimentacao_conciliada',
      detalhes: { movimentacaoId: saida, conciliacaoId },
    });
    expect(await lmn(cena)).toBe('L1 M0 N0');
    await saldoFecha(505_000n);
  });
});

describe('o que não precisa', () => {
  it('cenário 10: na conta caixa, nem o pagamento nem o ajuste; o extrato dela é uma lista vazia', async () => {
    const contaId = await inserirConta({ organizacaoId: cena.empresa, saldoInicial: '100.00' });
    const pago = await baixaEm(cena, { centavos: 5_000n, data: emDezembro(10), contaId });
    const corpo = { contaId, valor: '12.65', dataEfetiva: emDezembro(10) };
    const { id: ajustado } = await lancarOk(cena, ajuste(cena, corpo));
    expect(await situacoesDe(cena, [pago, ajustado])).toEqual(['nao_precisa', 'nao_precisa']);
    expect(await naConta(cena, contaId)).toEqual({ ativa: true, periodo: null, pendentes: 'L0 M0 N0' });
    expect(await idsDoExtrato({ ...cena, contaId })).toEqual([]);
    expect(await lmn(cena)).toBe('L0 M0 N0');
    expect(await centavosEm(contaId)).toBe(3_735n);
  });

  it('cenário 11: o ajuste manual não espera linha, mas pode ser conciliado', async () => {
    const corpo = { contaId: cena.contaId, valor: '12.65', dataEfetiva: emDezembro(10) };
    const { id } = await lancarOk(cena, ajuste(cena, corpo));
    expect(await situacoesDe(cena, [id])).toEqual(['nao_precisa']);
    expect(await lmn(cena)).toBe('L0 M0 N0');
    await conciliarOk(cena, { linhas: [await umaLinha(cena, -1_265n, 10)], movs: [id] });
    expect(await situacoesDe(cena, [id])).toEqual(['conciliada']);
    expect(await lmn(cena)).toBe('L0 M0 N0');
    await saldoFecha(1_003_735n);
  });

  it('cenário 14: a original e o estorno, cada um conciliado com a linha dele', async () => {
    const mov = await pagamento(cena, 100_000n);
    const { estorno } = await estornarOk(cena, mov, { dataEfetiva: emDezembro(12) });
    await conciliarOk(cena, { linhas: [await umaLinha(cena, -100_000n, 10)], movs: [mov] });
    await conciliarOk(cena, { linhas: [await umaLinha(cena, 100_000n, 12)], movs: [estorno.id] });
    expect(await situacoesDe(cena, [mov, estorno.id])).toEqual(['conciliada', 'conciliada']);
    expect(await lmn(cena)).toBe('L0 M0 N0');
    await saldoFecha(1_005_000n);
  });

  it('só o estorno do ajuste conciliado: a original segue o período, mesmo sendo ajuste', async () => {
    const noDia = async (dia: number): Promise<string> => {
      const corpo = { contaId: cena.contaId, valor: '12.65', dataEfetiva: emDezembro(dia) };
      const { id } = await lancarOk(cena, ajuste(cena, corpo));
      const { estorno } = await estornarOk(cena, id, { dataEfetiva: emDezembro(dia) });
      await conciliarOk(cena, { linhas: [await umaLinha(cena, 1_265n, 12)], movs: [estorno.id] });
      return id;
    };
    const [dentro, fora] = [await noDia(10), await noDia(25)];
    expect(await situacoesDe(cena, [dentro, fora])).toEqual(['pendente', 'sem_extrato']);
    expect(await lmn(cena)).toBe('L0 M1 N0');
    await saldoFecha(1_005_000n);
  });
});

describe('P-78: a nascida do extrato', () => {
  it('cenário 16: a linha explica o pagamento verdadeiro, e a tarifa criada dela sobra pendente', async () => {
    const linha = await umaLinha(cena, -5_000_000n, 15);
    const { movimentacao, conciliacao } = await criarOk(cena, linha);
    await desfazerOk(cena, conciliacao.id);
    const pago = await pagamento(cena, 5_000_000n, 15);
    await conciliarOk(cena, { linhas: [linha], movs: [pago] });
    expect(await situacoesDe(cena, [movimentacao.id, pago])).toEqual(['pendente', 'conciliada']);
    expect(await lmn(cena)).toBe('L0 M1 N1');
    await saldoFecha(-8_995_000n);
  });

  it('cenário 17: estornada, não espera mais; a linha continua pendente', async () => {
    const linha = await umaLinha(cena, -1_290n, 15);
    const { movimentacao, conciliacao } = await criarOk(cena, linha);
    await desfazerOk(cena, conciliacao.id);
    const { estorno } = await estornarOk(cena, movimentacao.id, { dataEfetiva: emDezembro(15) });
    expect(await situacoesDe(cena, [movimentacao.id, estorno.id])).toEqual(['nao_precisa', 'nao_precisa']);
    expect(await lmn(cena)).toBe('L1 M0 N0');
    await saldoFecha(1_005_000n);
  });

  it('cenário 18: a importação dela foi desfeita, e ela segue pendente fora do período', async () => {
    const daUma = await umaLinha(cena, -1_290n, 15);
    const daDuas = await umaLinha(cena, -1_290n, 28);
    const { movimentacao, conciliacao } = await criarOk(cena, daDuas);
    await desfazerOk(cena, conciliacao.id);
    const { id } = await conciliarOk(cena, { linhas: [daUma], movs: [movimentacao.id] });
    expect(resumo(await desfazerImportacao(cena, daDuas))).toBe('200');
    expect(await lmn(cena)).toBe('L0 M0 N0');
    await desfazerOk(cena, id);

    expect((await linhaDe(cena, movimentacao.id)).dataEfetiva).toBe(emDezembro(28));
    expect(await situacoesDe(cena, [movimentacao.id])).toEqual(['pendente']);
    expect(await naConta(cena, cena.contaId)).toEqual({
      ativa: true,
      periodo: DA_BASE,
      pendentes: 'L1 M1 N1',
    });
    await saldoFecha(1_003_710n);
  });
});

it('cenário 21: a conta inativa sai dos totais, mas não da lista nem do extrato', async () => {
  const contaId = await novaContaC();
  const doDia = { centavos: 3_000n, data: emDezembro(10), contaId };
  await baixaEm(cena, { ...doDia, tipo: 'receber' });
  await baixaEm(cena, doDia);
  await noExtrato(cena, [{ centavos: 3_000n }, { centavos: -3_000n }], contaId);
  expect(await lmn(cena)).toBe('L2 M2 N0');
  expect(await centavosEm(contaId)).toBe(0n);

  await mudarConta(contaId, { ativo: false }, dono);
  expect(await pendentesDe(cena)).toMatchObject({
    linhasPendentes: 0,
    emContasInativas: { linhasPendentes: 2 },
  });
  expect(await pendentesNoLivroDe(cena)).toMatchObject({
    movimentacoesPendentes: 0,
    nascidasDoExtrato: 0,
    emContasInativas: { movimentacoesPendentes: 2 },
  });
  expect(await naConta(cena, contaId)).toEqual({
    ativa: false,
    periodo: '2026-12-10 a 2026-12-10',
    pendentes: 'L2 M2 N0',
  });
  expect(await idsDoExtrato({ ...cena, contaId })).toHaveLength(2);
  expect(await linhasDe(cena, { contaId, situacaoConciliacao: 'pendente' })).toHaveLength(2);
});

it('cenário 22, RN-20: uma linha com o recebimento e a tarifa: nada pendente, duas movimentações', async () => {
  const recebido = await baixaEm(cena, { tipo: 'receber', centavos: 10_000n, data: emDezembro(15) });
  const movs = [recebido, await avulsa(cena, -290n, 15)];
  expect(await lmn(cena)).toBe('L0 M2 N0');
  const linha = await umaLinha(cena, 9_710n, 15);
  const { id: conciliacaoId, linhaIds } = await conciliarOk(cena, { linhas: [linha], movs });
  expect(linhaIds).toEqual([linha]);
  expect(await lmn(cena)).toBe('L0 M0 N0');
  const lidas = await linhasDe(cena, { conciliacaoId });
  expect(lidas.map(({ id }) => id).sort()).toEqual([...movs].sort());
  expect(lidas.map(({ situacaoConciliacao }) => situacaoConciliacao)).toEqual(['conciliada', 'conciliada']);
  await saldoFecha(1_014_710n);
});
