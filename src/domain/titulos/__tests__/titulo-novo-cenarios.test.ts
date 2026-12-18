// S4.3 · cenários do parecer do finance-analyst (17/12/2026), em centavos, montados como o service
// monta: `montarTituloNovo` (parcelamento pelo modo, rateio sobre o total, encargos por parcela).
// Os de 400 (formato) estão no validator; os que dependem do banco, na integração.
import { describe, expect, it } from 'vitest';
import type { CamposDoIntervalo } from '../intervalo-do-parcelamento.js';
import type { LinhaPorPercentual, LinhaPorValor } from '../rateio.js';
import type { EncargosPedidos } from '../montadores-do-titulo.js';
import { montarTituloNovo, type PedidoDeTituloNovo, type TituloNovo } from '../titulo-novo.js';
import { capturarRegra, centavos, data, pct } from './apoio.js';

const CAT_A = '019b0000-0000-7000-8000-00000000000a';
const CAT_B = '019b0000-0000-7000-8000-00000000000b';
const CENTRO_X = '019b0000-0000-7000-8000-0000000000c1';

const MENSAL: CamposDoIntervalo = { unidade: 'meses', quantidade: 1 };

/** Rateio de uma linha por valor que fecha o total dado. */
const umaLinha = (total: number): PedidoDeTituloNovo['rateio'] => ({
  modo: 'valor',
  linhas: [{ categoriaId: CAT_A, centroDeCustoId: null, valor: centavos(total) }],
});

/** Partes iguais com o intervalo dado; `iguais` é o mensal. */
const iguaisA =
  (intervalo: CamposDoIntervalo) =>
  (total: number, quantidade: number, desde: string): TituloNovo =>
    montarTituloNovo({
      parcelamento: {
        modo: 'partes_iguais',
        valorTotal: centavos(total),
        quantidade,
        primeiroVencimento: data(desde),
        intervalo,
      },
      rateio: umaLinha(total),
    });

const iguais = iguaisA(MENSAL);

function manual(parcelas: readonly [number, string][], total: number): TituloNovo {
  return montarTituloNovo({
    parcelamento: {
      modo: 'manual',
      parcelas: parcelas.map(([valor, vencimento]) => ({
        valor: centavos(valor),
        vencimento: data(vencimento),
      })),
    },
    rateio: umaLinha(total),
  });
}

const valores = (t: TituloNovo): bigint[] => t.parcelamento.parcelas.map((p) => p.valor.centavos);
const datas = (t: TituloNovo): string[] => t.parcelamento.parcelas.map((p) => p.vencimento.paraTexto());

function recusa(acao: () => unknown): [string, unknown] {
  const erro = capturarRegra(acao);
  return [erro.codigo, erro.detalhes];
}

describe('Parcelamento do título novo (S4.3, D52 b, RN-06): cenários P do parecer', () => {
  it('RN-06 P1: partes iguais 10000 em 3 desde 10/03/2027 → 3333 · 3333 · 3334 em 10/03, 10/04, 10/05', () => {
    const t = iguais(10000, 3, '2027-03-10');
    expect(valores(t)).toEqual([3333n, 3333n, 3334n]);
    expect(datas(t)).toEqual(['2027-03-10', '2027-04-10', '2027-05-10']);
    expect(t.parcelamento.total.centavos).toBe(10000n);
  });

  it('RN-06 P2/P3: 200 em 3 → 66 · 66 · 68; 3 em 3 → 1 · 1 · 1', () => {
    expect(valores(iguais(200, 3, '2027-03-10'))).toEqual([66n, 66n, 68n]);
    expect(valores(iguais(3, 3, '2027-03-10'))).toEqual([1n, 1n, 1n]);
  });

  it('RN-06 P4: 2 em 3 → 422 parcelamento_invalido parcela_sem_valor', () => {
    expect(recusa(() => iguais(2, 3, '2027-03-10'))).toEqual([
      'parcelamento_invalido',
      { motivo: 'parcela_sem_valor' },
    ]);
  });

  it('P7: mensal desde 31/01/2027, 4 → 31/01 · 28/02 · 31/03 · 30/04/2027', () => {
    expect(datas(iguais(400, 4, '2027-01-31'))).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
    ]);
  });

  it('P8: desde 31/01/2028 (bissexto), 3 → 31/01 · 29/02 · 31/03/2028', () => {
    expect(datas(iguais(300, 3, '2028-01-31'))).toEqual(['2028-01-31', '2028-02-29', '2028-03-31']);
  });

  it('P9: de 2 em 2 meses desde 31/12/2026, 3 → 31/12/2026 · 28/02/2027 · 30/04/2027', () => {
    const t = iguaisA({ unidade: 'meses', quantidade: 2 })(300, 3, '2026-12-31');
    expect(datas(t)).toEqual(['2026-12-31', '2027-02-28', '2027-04-30']);
  });

  it('P10: de 12 em 12 meses desde 29/02/2028, 5 → sempre a partir da 1ª (volta a 29/02 em 2032)', () => {
    const t = iguaisA({ unidade: 'meses', quantidade: 12 })(500, 5, '2028-02-29');
    expect(datas(t)).toEqual(['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
  });

  it('P11: mensal desde 30/11/2026, 3 → 30/11/2026 · 30/12/2026 · 30/01/2027', () => {
    expect(datas(iguais(300, 3, '2026-11-30'))).toEqual(['2026-11-30', '2026-12-30', '2027-01-30']);
  });

  it('P12: intervalo de 13 meses ou 366 dias → 422 parcelamento_invalido intervalo_fora_da_faixa', () => {
    const esperado = ['parcelamento_invalido', { motivo: 'intervalo_fora_da_faixa' }];
    expect(recusa(() => iguaisA({ unidade: 'meses', quantidade: 13 })(200, 2, '2027-01-31'))).toEqual(
      esperado,
    );
    expect(recusa(() => iguaisA({ unidade: 'dias', quantidade: 366 })(200, 2, '2027-01-31'))).toEqual(
      esperado,
    );
  });

  it('P13/P14: de 30 em 30 dias desde 31/01/2027 e 31/01/2028 (bissexto)', () => {
    const trinta: CamposDoIntervalo = { unidade: 'dias', quantidade: 30 };
    expect(datas(iguaisA(trinta)(300, 3, '2027-01-31'))).toEqual(['2027-01-31', '2027-03-02', '2027-04-01']);
    expect(datas(iguaisA(trinta)(300, 3, '2028-01-31'))).toEqual(['2028-01-31', '2028-03-01', '2028-03-31']);
  });

  it('P15: de 7 em 7 dias desde sábado 02/01/2027 → 02/01 · 09/01 · 16/01 (sem ajuste de fim de semana)', () => {
    const t = iguaisA({ unidade: 'dias', quantidade: 7 })(300, 3, '2027-01-02');
    expect(datas(t)).toEqual(['2027-01-02', '2027-01-09', '2027-01-16']);
  });

  it('RN-06 P16: manual [10000 15/03, 5000 15/01, 7550 15/02] → renumera pelo vencimento; total 22550', () => {
    const t = manual(
      [
        [10000, '2027-03-15'],
        [5000, '2027-01-15'],
        [7550, '2027-02-15'],
      ],
      22550,
    );
    expect(
      t.parcelamento.parcelas.map((p) => [p.numero, p.valor.centavos, p.vencimento.paraTexto()]),
    ).toEqual([
      [1, 5000n, '2027-01-15'],
      [2, 7550n, '2027-02-15'],
      [3, 10000n, '2027-03-15'],
    ]);
    expect(t.parcelamento.total.centavos).toBe(22550n);
  });

  it('P17: manual [1000 10/03, 2000 10/03] → nº1 1000 · nº2 2000 (ordem do corpo)', () => {
    const t = manual(
      [
        [1000, '2027-03-10'],
        [2000, '2027-03-10'],
      ],
      3000,
    );
    expect(t.parcelamento.parcelas.map((p) => [p.numero, p.valor.centavos])).toEqual([
      [1, 1000n],
      [2, 2000n],
    ]);
  });

  it('RN-06 P18: parcela manual 0.00 → 422 parcela_sem_valor', () => {
    expect(recusa(() => manual([[0, '2027-03-10']], 0))).toEqual([
      'parcelamento_invalido',
      { motivo: 'parcela_sem_valor' },
    ]);
  });

  it('RN-06 P19: 2 × 9999999999999.99 → 422 total_fora_da_faixa (soma passa de numeric(15,2))', () => {
    const teto = 999_999_999_999_999;
    const erro = capturarRegra(() =>
      montarTituloNovo({
        parcelamento: {
          modo: 'manual',
          parcelas: [
            { valor: centavos(teto), vencimento: data('2027-03-10') },
            { valor: centavos(teto), vencimento: data('2027-04-10') },
          ],
        },
        rateio: umaLinha(1),
      }),
    );
    expect([erro.codigo, erro.detalhes]).toEqual([
      'parcelamento_invalido',
      { motivo: 'total_fora_da_faixa' },
    ]);
  });
});

/** Título de uma parcela de `total`, com o rateio dado. */
function comRateio(total: number, rateio: PedidoDeTituloNovo['rateio']): TituloNovo {
  return montarTituloNovo({
    parcelamento: { modo: 'manual', parcelas: [{ valor: centavos(total), vencimento: data('2027-03-10') }] },
    rateio,
  });
}

const porPct = (...linhas: [string, string, string | null][]): PedidoDeTituloNovo['rateio'] => ({
  modo: 'percentual',
  linhas: linhas.map(([categoriaId, percentual, centro]): LinhaPorPercentual => ({
    categoriaId,
    centroDeCustoId: centro,
    percentual: pct(percentual),
  })),
});

const porValor = (...linhas: [string, number, string | null][]): PedidoDeTituloNovo['rateio'] => ({
  modo: 'valor',
  linhas: linhas.map(([categoriaId, valor, centro]): LinhaPorValor => ({
    categoriaId,
    centroDeCustoId: centro,
    valor: centavos(valor),
  })),
});

const linhasDe = (t: TituloNovo): bigint[] => t.rateio.linhas.map((l) => l.valor.centavos);

describe('Rateio do título novo (S4.3, RN-06): cenários R do parecer, sobre o total do título', () => {
  it('RN-06 R1: 10000 com 66.6667/33.3333 → 6667 · 3333; percentuais guardados como vieram', () => {
    const t = comRateio(10000, porPct([CAT_A, '66.6667', null], [CAT_B, '33.3333', null]));
    expect(linhasDe(t)).toEqual([6667n, 3333n]);
    expect(t.rateio.linhas.map((l) => l.percentual?.paraDecimal())).toEqual(['66.6667', '33.3333']);
  });

  it('RN-06 R2: ordem invertida → 3333 · 6667 (o resto vai para a última linha do corpo)', () => {
    expect(linhasDe(comRateio(10000, porPct([CAT_B, '33.3333', null], [CAT_A, '66.6667', null])))).toEqual([
      3333n,
      6667n,
    ]);
  });

  it('RN-06 R3/R4: total 1 com 66.6667/33.3333 → rateio_linha_sem_valor; total 10001 → 6667 · 3334', () => {
    const rateio = porPct([CAT_A, '66.6667', null], [CAT_B, '33.3333', null]);
    expect(recusa(() => comRateio(1, rateio))[0]).toBe('rateio_linha_sem_valor');
    expect(linhasDe(comRateio(10001, rateio))).toEqual([6667n, 3334n]);
  });

  it('RN-06 R5/R6/R7: 50/50 de 1 → sem valor; de 3 → 2 · 1; de 5 → 2 · 3 (meio-para-par)', () => {
    const meio = porPct([CAT_A, '50', null], [CAT_B, '50', null]);
    expect(recusa(() => comRateio(1, meio))[0]).toBe('rateio_linha_sem_valor');
    expect(linhasDe(comRateio(3, meio))).toEqual([2n, 1n]);
    expect(linhasDe(comRateio(5, meio))).toEqual([2n, 3n]);
  });

  it('RN-06 R8: percentuais somando 99.9999 ou 100.0001 → 422 rateio_nao_fecha', () => {
    expect(recusa(() => comRateio(10000, porPct([CAT_A, '50', null], [CAT_B, '49.9999', null])))[0]).toBe(
      'rateio_nao_fecha',
    );
    expect(recusa(() => comRateio(10000, porPct([CAT_A, '50', null], [CAT_B, '50.0001', null])))[0]).toBe(
      'rateio_nao_fecha',
    );
  });

  it('RN-06 R9: linha de 0% → 422 rateio_linha_sem_valor', () => {
    expect(recusa(() => comRateio(10000, porPct([CAT_A, '100', null], [CAT_B, '0', null])))[0]).toBe(
      'rateio_linha_sem_valor',
    );
  });

  it('RN-06 R11: por valor 6000+3999 e 6000+4001 de 10000 → 422 rateio_nao_fecha', () => {
    expect(recusa(() => comRateio(10000, porValor([CAT_A, 6000, null], [CAT_B, 3999, null])))[0]).toBe(
      'rateio_nao_fecha',
    );
    expect(recusa(() => comRateio(10000, porValor([CAT_A, 6000, null], [CAT_B, 4001, null])))[0]).toBe(
      'rateio_nao_fecha',
    );
  });

  it('RN-06 R12: por valor 10000 + 0 → 422 rateio_linha_sem_valor', () => {
    expect(recusa(() => comRateio(10000, porValor([CAT_A, 10000, null], [CAT_B, 0, null])))[0]).toBe(
      'rateio_linha_sem_valor',
    );
  });

  it('R13/R14: (A, sem centro) duas vezes → rateio_linha_repetida; (A, X) + (A, sem) → aceito', () => {
    expect(recusa(() => comRateio(10000, porValor([CAT_A, 5000, null], [CAT_A, 5000, null])))[0]).toBe(
      'rateio_linha_repetida',
    );
    expect(linhasDe(comRateio(10000, porValor([CAT_A, 5000, CENTRO_X], [CAT_A, 5000, null])))).toEqual([
      5000n,
      5000n,
    ]);
  });

  it('RN-06 R16: rateio sobre parcelamento de 3 vale sobre o total (10000 → 6667 · 3333, não por parcela)', () => {
    const t = montarTituloNovo({
      parcelamento: {
        modo: 'partes_iguais',
        valorTotal: centavos(10000),
        quantidade: 3,
        primeiroVencimento: data('2027-03-10'),
        intervalo: MENSAL,
      },
      rateio: porPct([CAT_A, '66.6667', null], [CAT_B, '33.3333', null]),
    });
    expect(linhasDe(t)).toEqual([6667n, 3333n]);
  });
});

/** 10000 em 3 (3333 · 3333 · 3334) em 10/03, 10/04 e 10/05/2027 com os encargos dados. */
function comEncargos(encargos: EncargosPedidos): TituloNovo {
  return montarTituloNovo({
    parcelamento: {
      modo: 'partes_iguais',
      valorTotal: centavos(10000),
      quantidade: 3,
      primeiroVencimento: data('2027-03-10'),
      intervalo: MENSAL,
    },
    rateio: umaLinha(10000),
    encargos,
  });
}

const ZERO = { multa: pct('0'), jurosAoMes: pct('0') };
const desconto = (valor: number, ate: string): EncargosPedidos => ({
  ...ZERO,
  desconto: centavos(valor),
  descontoAte: data(ate),
});

describe('Encargos do título novo (S4.3, D52 i): desconto fixo POR PARCELA, cenários E do parecer', () => {
  it('D52 i E1/E3: desconto 3332 até 05/03 ou até o 1º vencimento (10/03) cabe nas 3 parcelas', () => {
    expect(comEncargos(desconto(3332, '2027-03-05')).encargos.desconto.centavos).toBe(3332n);
    expect(comEncargos(desconto(3332, '2027-03-10')).encargos.descontoAte?.paraTexto()).toBe('2027-03-10');
  });

  it('D52 i E2: desconto 3333 = valor da 1ª parcela → 422 desconto_maior_que_parcela, parcela 1', () => {
    expect(recusa(() => comEncargos(desconto(3333, '2027-03-05')))).toEqual([
      'encargos_invalidos',
      { motivo: 'desconto_maior_que_parcela', parcela: 1 },
    ]);
  });

  it('D52 i E4: desconto até 11/03 (depois do 1º vencimento) → 422 desconto_depois_do_vencimento, parcela 1', () => {
    expect(recusa(() => comEncargos(desconto(3332, '2027-03-11')))).toEqual([
      'encargos_invalidos',
      { motivo: 'desconto_depois_do_vencimento', parcela: 1 },
    ]);
  });

  it('D52 i E5: manual [5000 10/03, 1000 10/04], desconto 2000 até 01/03 → falha na parcela 2', () => {
    const erro = capturarRegra(() =>
      montarTituloNovo({
        parcelamento: {
          modo: 'manual',
          parcelas: [
            { valor: centavos(5000), vencimento: data('2027-03-10') },
            { valor: centavos(1000), vencimento: data('2027-04-10') },
          ],
        },
        rateio: umaLinha(6000),
        encargos: desconto(2000, '2027-03-01'),
      }),
    );
    expect([erro.codigo, erro.detalhes]).toEqual([
      'encargos_invalidos',
      { motivo: 'desconto_maior_que_parcela', parcela: 2 },
    ]);
  });

  it('D52 i E6: desconto sem data → desconto_sem_data; data sem desconto → data_sem_desconto', () => {
    expect(recusa(() => comEncargos({ ...ZERO, desconto: centavos(100) }))).toEqual([
      'encargos_invalidos',
      { motivo: 'desconto_sem_data' },
    ]);
    expect(recusa(() => comEncargos({ ...ZERO, descontoAte: data('2027-03-01') }))).toEqual([
      'encargos_invalidos',
      { motivo: 'data_sem_desconto' },
    ]);
  });

  it('D52 i E7: multa 100.0001 → 422 percentual_fora_da_faixa; 100 aceito', () => {
    expect(recusa(() => comEncargos({ multa: pct('100.0001'), jurosAoMes: pct('0') }))).toEqual([
      'encargos_invalidos',
      { motivo: 'percentual_fora_da_faixa' },
    ]);
    expect(comEncargos({ multa: pct('100'), jurosAoMes: pct('0') }).encargos.multa.paraDecimal()).toBe(
      '100.0000',
    );
  });

  it('D52 i E8/E9: sem encargos → tudo zero; multa 2 e juros 1 → "2.0000"/"1.0000"', () => {
    const vazia = iguais(10000, 3, '2027-03-10').encargos;
    expect([vazia.multa.paraDecimal(), vazia.jurosAoMes.paraDecimal(), vazia.desconto.paraDecimal()]).toEqual(
      ['0.0000', '0.0000', '0.00'],
    );
    expect(vazia.descontoAte).toBeNull();
    const cheia = comEncargos({ multa: pct('2'), jurosAoMes: pct('1') }).encargos;
    expect([cheia.multa.paraDecimal(), cheia.jurosAoMes.paraDecimal()]).toEqual(['2.0000', '1.0000']);
  });
});
