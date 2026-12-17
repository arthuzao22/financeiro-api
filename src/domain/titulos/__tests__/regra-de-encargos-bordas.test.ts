import { describe, expect, it } from 'vitest';
import { RegraDeEncargos, type CamposDosEncargos, type ParcelaDosEncargos } from '../regra-de-encargos.js';
import { capturarRegra, centavos, data, pct } from './apoio.js';

const QUARTA = data('2027-03-10');
const parcela: ParcelaDosEncargos = { valor: centavos(100000), vencimento: QUARTA };

const SEM_DESCONTO = { desconto: centavos(0), descontoAte: null };

function regra(multa: string, juros: string): RegraDeEncargos {
  return RegraDeEncargos.de({ multa: pct(multa), jurosAoMes: pct(juros), ...SEM_DESCONTO });
}

function encargos(
  comRegra: RegraDeEncargos,
  pagamento: { principal: number; data: string; saldoAntes?: number },
  alvo: ParcelaDosEncargos = parcela,
): [bigint, bigint, bigint] {
  const saldoAntes = pagamento.saldoAntes === undefined ? alvo.valor : centavos(pagamento.saldoAntes);
  const e = comRegra.calcular(alvo, {
    principal: centavos(pagamento.principal),
    saldoAntes,
    data: data(pagamento.data),
  });
  return [e.multa.centavos, e.juros.centavos, e.desconto.centavos];
}

const padrao = regra('2', '1');

describe('RegraDeEncargos: cenários do parecer (D50 c), em centavos', () => {
  it.each([
    ['2027-03-01', [0n, 0n, 0n]],
    ['2027-03-09', [0n, 0n, 0n]],
    ['2027-03-10', [0n, 0n, 0n]],
    ['2027-03-11', [2000n, 33n, 0n]],
    ['2027-04-09', [2000n, 1000n, 0n]],
    ['2027-04-24', [2000n, 1500n, 0n]],
    ['2037-03-10', [2000n, 121767n, 0n]],
  ])('sem desconto, 2%% + 1%% a.m., pago em %s → [multa, juros, desconto]', (pagoEm, esperado) => {
    expect(encargos(padrao, { principal: 100000, data: pagoEm })).toEqual(esperado);
  });

  it.each([
    [33333, 11n],
    [4500, 2n],
    [7500, 2n],
  ])('RN-06: juros 1%% a.m. por 1 dia sobre %i → %s (uma rodada, meio-para-par)', (principal, esperado) => {
    expect(encargos(regra('0', '1'), { principal, data: '2027-03-11' })[1]).toBe(esperado);
  });

  it.each([
    [150, 2n],
    [250, 2n],
    [350, 4n],
  ])('RN-06: multa 1%% sobre %i → %s (meio-para-par)', (principal, esperado) => {
    expect(encargos(regra('1', '0'), { principal, data: '2027-03-11' })[0]).toBe(esperado);
  });
});

describe('RegraDeEncargos: principal parcial (RN-13: base é o principal quitado)', () => {
  it('pagou 40000 de 100000 com 45 dias de atraso → multa 800, juros 600', () => {
    expect(encargos(padrao, { principal: 40000, data: '2027-04-24' })).toEqual([800n, 600n, 0n]);
  });

  it('60000 + 40000 em 2027-04-24 somam 2000 e 1500, iguais ao integral (nenhum meio centavo aqui)', () => {
    const primeiro = encargos(padrao, { principal: 60000, saldoAntes: 100000, data: '2027-04-24' });
    const segundo = encargos(padrao, { principal: 40000, saldoAntes: 40000, data: '2027-04-24' });
    expect([primeiro[0] + segundo[0], primeiro[1] + segundo[1]]).toEqual([2000n, 1500n]);
  });

  it('D50 c: cada pagamento arredonda por conta própria; 1% a.m., 1 dia: 1500 + 1500 → 0 + 0, 3000 → 1', () => {
    const alvo = { valor: centavos(3000), vencimento: QUARTA };
    const juros = regra('0', '1');
    const primeiro = encargos(juros, { principal: 1500, saldoAntes: 3000, data: '2027-03-11' }, alvo);
    const segundo = encargos(juros, { principal: 1500, saldoAntes: 1500, data: '2027-03-11' }, alvo);
    const integral = encargos(juros, { principal: 3000, data: '2027-03-11' }, alvo);
    expect([primeiro[1], segundo[1], integral[1]]).toEqual([0n, 0n, 1n]);
  });

  it('juros nunca incidem sobre a multa: com multa 100% os juros são os mesmos de multa 0%', () => {
    const comMulta = encargos(regra('100', '1'), { principal: 100000, data: '2027-04-24' });
    const semMulta = encargos(regra('0', '1'), { principal: 100000, data: '2027-04-24' });
    expect(comMulta).toEqual([100000n, 1500n, 0n]);
    expect(comMulta[1]).toBe(semMulta[1]);
  });
});

describe('RegraDeEncargos: limites de 100% (sem teto legal)', () => {
  it.each([
    ['2027-03-11', [100000n, 3333n, 0n]],
    ['2027-04-09', [100000n, 100000n, 0n]],
    ['2027-04-24', [100000n, 150000n, 0n]],
  ])('multa 100%% e juros 100%% a.m., pago em %s', (pagoEm, esperado) => {
    expect(encargos(regra('100', '100'), { principal: 100000, data: pagoEm })).toEqual(esperado);
  });

  it.each([
    ['multa 100,0001%', { multa: pct('100.0001') }],
    ['juros 100,0001% a.m.', { jurosAoMes: pct('100.0001') }],
    ['juros 999,9999% a.m.', { jurosAoMes: pct('999.9999') }],
  ])('%s → encargos_invalidos (percentual_fora_da_faixa)', (_, troca) => {
    const campos: CamposDosEncargos = { multa: pct('2'), jurosAoMes: pct('1'), ...SEM_DESCONTO, ...troca };
    const erro = capturarRegra(() => RegraDeEncargos.de(campos));
    expect([erro.codigo, erro.detalhes]).toEqual([
      'encargos_invalidos',
      { motivo: 'percentual_fora_da_faixa' },
    ]);
  });
});

describe('RegraDeEncargos: vencimento no fim de semana (D50 c, feriados fora: P-32)', () => {
  const venceEm = (texto: string): ParcelaDosEncargos => ({
    valor: centavos(100000),
    vencimento: data(texto),
  });

  it.each([
    ['sábado 2027-05-15, pago no domingo', '2027-05-15', '2027-05-16', [0n, 0n, 0n]],
    ['sábado 2027-05-15, pago na segunda', '2027-05-15', '2027-05-17', [0n, 0n, 0n]],
    ['sábado 2027-05-15, pago na terça (3 dias)', '2027-05-15', '2027-05-18', [2000n, 100n, 0n]],
    ['domingo 2027-05-16, pago na segunda', '2027-05-16', '2027-05-17', [0n, 0n, 0n]],
    ['domingo 2027-05-16, pago na terça (2 dias → 66,67 → 67)', '2027-05-16', '2027-05-18', [2000n, 67n, 0n]],
    ['sexta 2027-05-14, pago no sábado (sem tolerância)', '2027-05-14', '2027-05-15', [2000n, 33n, 0n]],
    ['segunda 2027-05-17, pago na terça', '2027-05-17', '2027-05-18', [2000n, 33n, 0n]],
  ])('%s', (...[, vencimento, pagoEm, esperado]) => {
    expect(encargos(padrao, { principal: 100000, data: pagoEm }, venceEm(vencimento))).toEqual(esperado);
  });
});

describe('RegraDeEncargos: desconto (D50 c)', () => {
  const comDesconto = (desconto: number, ate: string): RegraDeEncargos =>
    RegraDeEncargos.de({
      multa: pct('2'),
      jurosAoMes: pct('1'),
      desconto: centavos(desconto),
      descontoAte: data(ate),
    });

  it.each([
    ['2027-02-01', [0n, 0n, 5000n]],
    ['2027-03-05', [0n, 0n, 5000n]],
    ['2027-03-06', [0n, 0n, 0n]],
    ['2027-03-11', [2000n, 33n, 0n]],
  ])('desconto 5000 até 2027-03-05, pago em %s (inclusivo)', (pagoEm, esperado) => {
    expect(encargos(comDesconto(5000, '2027-03-05'), { principal: 100000, data: pagoEm })).toEqual(esperado);
  });

  it('desconto até o próprio vencimento: vale no dia do vencimento, some no dia seguinte', () => {
    const r = comDesconto(5000, '2027-03-10');
    expect(() => {
      r.conferir(parcela);
    }).not.toThrow();
    expect(encargos(r, { principal: 100000, data: '2027-03-10' })).toEqual([0n, 0n, 5000n]);
    expect(encargos(r, { principal: 100000, data: '2027-03-11' })).toEqual([2000n, 33n, 0n]);
  });

  it('desconto de valor − 1 centavo é aceito; igual ao valor é recusado', () => {
    expect(() => {
      comDesconto(99999, '2027-03-01').conferir(parcela);
    }).not.toThrow();
    const erro = capturarRegra(() => {
      comDesconto(100000, '2027-03-01').conferir(parcela);
    });
    expect([erro.codigo, erro.detalhes]).toEqual([
      'encargos_invalidos',
      { motivo: 'desconto_maior_que_parcela' },
    ]);
  });

  it('desconto_ate um dia depois do vencimento → desconto_depois_do_vencimento', () => {
    const erro = capturarRegra(() => {
      comDesconto(10, '2027-03-11').conferir(parcela);
    });
    expect(erro.detalhes).toEqual({ motivo: 'desconto_depois_do_vencimento' });
  });

  it.each([
    ['desconto negativo', { desconto: centavos(-1), descontoAte: data('2027-03-01') }, 'desconto_negativo'],
    ['desconto sem data', { desconto: centavos(10), descontoAte: null }, 'desconto_sem_data'],
    ['data sem desconto', { desconto: centavos(0), descontoAte: data('2027-03-01') }, 'data_sem_desconto'],
  ])('%s → encargos_invalidos (%s)', (_, troca, motivo) => {
    const erro = capturarRegra(() => RegraDeEncargos.de({ multa: pct('0'), jurosAoMes: pct('0'), ...troca }));
    expect([erro.codigo, erro.status, erro.detalhes]).toEqual(['encargos_invalidos', 422, { motivo }]);
  });

  it('regra vazia expõe tudo zero e não recusa nenhuma parcela', () => {
    const vazia = RegraDeEncargos.vazia();
    expect([
      vazia.multa.ehZero(),
      vazia.jurosAoMes.ehZero(),
      vazia.desconto.ehZero(),
      vazia.descontoAte,
    ]).toEqual([true, true, true, null]);
    expect(() => {
      vazia.conferir({ valor: centavos(1), vencimento: QUARTA });
    }).not.toThrow();
    expect(encargos(vazia, { principal: 100000, data: '2037-03-10' })).toEqual([0n, 0n, 0n]);
  });
});
