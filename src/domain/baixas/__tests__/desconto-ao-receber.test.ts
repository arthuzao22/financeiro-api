// S6.F5 (D89) · parcela de 100000 com desconto de 5000 até 10/12; valores em centavos.
import { describe, expect, it } from 'vitest';
import { centavos, data, pct } from '../../titulos/__tests__/apoio.js';
import { RegraDeEncargos } from '../../titulos/regra-de-encargos.js';
import { Baixa } from '../baixa.js';
import { descontoAcimaDoSugerido, descontoSemJustificativa } from '../desconto-ao-receber.js';

const PARCELA = {
  valor: centavos(100_000),
  valorBaixado: centavos(0),
  vencimento: data('2026-12-14'),
  encargos: RegraDeEncargos.de({
    multa: pct('2'),
    jurosAoMes: pct('1'),
    desconto: centavos(5_000),
    descontoAte: data('2026-12-10'),
  }),
};

const baixaDe = (pago: number, desconto: number, em: string): Baixa =>
  Baixa.registrar(
    PARCELA,
    {
      valorPago: centavos(pago),
      encargos: { multa: centavos(0), juros: centavos(0), desconto: centavos(desconto) },
      data: data(em),
    },
    data('2026-12-31'),
  );

const PRAZO = '2026-12-10';

describe('desconto ao receber', () => {
  it.each([
    ['o sugerido', 95_000, 5_000, PRAZO, null],
    ['um centavo acima', 94_999, 5_001, PRAZO, [5_000n, 5_001n]],
    ['abaixo', 96_000, 4_000, PRAZO, null],
    ['fora do prazo', 95_000, 5_000, '2026-12-11', [0n, 5_000n]],
    ['parcial', 47_500, 2_500, PRAZO, [0n, 2_500n]],
    ['parcial sem desconto', 50_000, 0, PRAZO, null],
    ['um centavo recebido', 1, 99_999, PRAZO, [5_000n, 99_999n]],
  ] as const)('%s', (...caso) => {
    const [, pago, desconto, em, esperado] = caso;
    const baixa = baixaDe(pago, desconto, em);
    const acima = descontoAcimaDoSugerido({ tipo: 'receber', parcela: PARCELA }, baixa);
    expect(acima === null ? null : [acima.sugerido.centavos, acima.informado.centavos]).toEqual(esperado);
    expect(descontoAcimaDoSugerido({ tipo: 'pagar', parcela: PARCELA }, baixa)).toBeNull();
  });

  it('sem justificativa: o sugerido ao receber, até zero; ao pagar, não se aplica', () => {
    const inteira = { principal: centavos(100_000), data: data(PRAZO) };
    const maximo = (pagamento: typeof inteira): bigint | undefined =>
      descontoSemJustificativa({ tipo: 'receber', parcela: PARCELA }, pagamento)?.centavos;
    expect(maximo(inteira)).toBe(5_000n);
    expect(maximo({ ...inteira, principal: centavos(99_999) })).toBe(0n);
    expect(maximo({ ...inteira, data: data('2026-12-11') })).toBe(0n);
    expect(descontoSemJustificativa({ tipo: 'pagar', parcela: PARCELA }, inteira)).toBeNull();
  });
});
