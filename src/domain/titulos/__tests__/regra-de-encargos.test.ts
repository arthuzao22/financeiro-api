import { describe, expect, it } from 'vitest';
import { ErroRegra } from '../../../shared/errors/index.js';
import { RegraDeEncargos } from '../regra-de-encargos.js';
import { capturarRegra, centavos, data, pct } from './apoio.js';

const regra = RegraDeEncargos.de({
  multa: pct('2'),
  jurosAoMes: pct('1'),
  desconto: centavos(5000),
  descontoAte: data('2027-03-05'),
});
const parcela = { valor: centavos(100000), vencimento: data('2027-03-10') };

function encargos(pagoEm: string, alvo = parcela, comRegra = regra): [bigint, bigint, bigint] {
  const e = comRegra.calcular(alvo, { principal: alvo.valor, saldoAntes: alvo.valor, data: data(pagoEm) });
  return [e.multa.centavos, e.juros.centavos, e.desconto.centavos];
}

describe('RegraDeEncargos (D50 c)', () => {
  it.each([
    ['2027-03-05', [0n, 0n, 5000n]],
    ['2027-03-06', [0n, 0n, 0n]],
    ['2027-03-10', [0n, 0n, 0n]],
    ['2027-03-11', [2000n, 33n, 0n]],
    ['2027-04-24', [2000n, 1500n, 0n]],
  ])(
    'parcela 100000 venc. 2027-03-10, pago em %s → multa, juros e desconto esperados',
    (pagoEm, esperado) => {
      expect(encargos(pagoEm)).toEqual(esperado);
    },
  );

  it('vencimento no sábado: sem encargos até a segunda; depois conta desde o sábado', () => {
    const sabado = { valor: centavos(100000), vencimento: data('2027-05-15') };
    expect(encargos('2027-05-17', sabado)).toEqual([0n, 0n, 0n]);
    expect(encargos('2027-05-18', sabado)).toEqual([2000n, 100n, 0n]);
  });

  it('multa arredonda meio-para-par: 1% de 150 → 2; de 250 → 2', () => {
    const umPorCento = RegraDeEncargos.de({
      multa: pct('1'),
      jurosAoMes: pct('0'),
      desconto: centavos(0),
      descontoAte: null,
    });
    const multa = (valor: number): bigint =>
      umPorCento.calcular(parcela, {
        principal: centavos(valor),
        saldoAntes: parcela.valor,
        data: data('2027-03-11'),
      }).multa.centavos;
    expect([multa(150), multa(250)]).toEqual([2n, 2n]);
  });

  it('regra vazia → tudo zero', () => {
    expect(encargos('2027-12-31', parcela, RegraDeEncargos.vazia())).toEqual([0n, 0n, 0n]);
  });

  it.each([
    ['multa acima de 100%', { multa: pct('100.0001') }],
    ['desconto sem data', { descontoAte: null }],
  ])('%s → encargos_invalidos', (_, troca) => {
    const campos = {
      multa: pct('2'),
      jurosAoMes: pct('1'),
      desconto: centavos(10),
      descontoAte: data('2027-03-01'),
    };
    expect(capturarRegra(() => RegraDeEncargos.de({ ...campos, ...troca })).codigo).toBe(
      'encargos_invalidos',
    );
  });

  it('desconto ≥ valor ou desconto_ate depois do vencimento → encargos_invalidos', () => {
    const grande = RegraDeEncargos.de({
      multa: pct('0'),
      jurosAoMes: pct('0'),
      desconto: centavos(100000),
      descontoAte: data('2027-03-01'),
    });
    expect(
      capturarRegra(() => {
        grande.conferir(parcela);
      }).codigo,
    ).toBe('encargos_invalidos');
    const tarde = RegraDeEncargos.de({
      multa: pct('0'),
      jurosAoMes: pct('0'),
      desconto: centavos(10),
      descontoAte: data('2027-03-11'),
    });
    expect(
      capturarRegra(() => {
        tarde.conferir(parcela);
      }).codigo,
    ).toBe('encargos_invalidos');
    expect(() => {
      regra.conferir(parcela);
    }).not.toThrow();
  });
});

describe("RegraDeEncargos: desconto só para quem quita de uma vez (D50 c')", () => {
  const pagar = (principal: number, saldoAntes: number, em: string): [bigint, bigint, bigint] => {
    const e = regra.calcular(parcela, {
      principal: centavos(principal),
      saldoAntes: centavos(saldoAntes),
      data: data(em),
    });
    return [e.multa.centavos, e.juros.centavos, e.desconto.centavos];
  };

  it('baixas de 40000 (03-01) e 60000 (03-04) → desconto 0 e 0', () => {
    expect(pagar(40000, 100000, '2027-03-01')).toEqual([0n, 0n, 0n]);
    expect(pagar(60000, 60000, '2027-03-04')).toEqual([0n, 0n, 0n]);
  });

  it('integral 100000 com saldoAntes 100000 em 03-05 → desconto 5000', () => {
    expect(pagar(100000, 100000, '2027-03-05')).toEqual([0n, 0n, 5000n]);
  });

  it('principal 60000 que quita com saldoAntes 60000 (houve baixa antes) → desconto 0', () => {
    expect(pagar(60000, 60000, '2027-03-05')).toEqual([0n, 0n, 0n]);
  });

  it('atraso: 40000 em 2027-04-24 com saldoAntes 100000 → [800, 600, 0]', () => {
    expect(pagar(40000, 100000, '2027-04-24')).toEqual([800n, 600n, 0n]);
  });

  it.each([
    ['principal > saldoAntes', 60000, 50000],
    ['principal zero', 0, 100000],
    ['saldoAntes > valor da parcela', 100000, 100001],
  ])('%s → Error de programação', (_, principal, saldoAntes) => {
    expect(() => pagar(principal, saldoAntes, '2027-03-05')).toThrow(Error);
    expect(() => pagar(principal, saldoAntes, '2027-03-05')).not.toThrow(ErroRegra);
  });

  it('calcular confere a regra: desconto_ate depois do vencimento → desconto_depois_do_vencimento', () => {
    const tarde = RegraDeEncargos.de({
      multa: pct('0'),
      jurosAoMes: pct('0'),
      desconto: centavos(10),
      descontoAte: data('2027-03-11'),
    });
    const erro = capturarRegra(() =>
      tarde.calcular(parcela, {
        principal: parcela.valor,
        saldoAntes: parcela.valor,
        data: data('2027-03-01'),
      }),
    );
    expect([erro.codigo, erro.detalhes]).toEqual([
      'encargos_invalidos',
      { motivo: 'desconto_depois_do_vencimento' },
    ]);
  });
});
