import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { Dinheiro } from '../../valores/dinheiro.js';
import { MAXIMO_DE_PARCELAS, Parcelamento, type ParcelaInformada } from '../parcelamento.js';
import type { CamposDoIntervalo } from '../intervalo-do-parcelamento.js';
import { capturarRegra, centavos, data } from './apoio.js';

const TETO = 999_999_999_999_999n;

function iguais(total: bigint, quantidade: number, intervalo: CamposDoIntervalo): Parcelamento {
  return Parcelamento.emPartesIguais({
    total: grande(total),
    quantidade,
    primeiroVencimento: data('2027-01-31'),
    intervalo,
  });
}
const grande = (valor: bigint): Dinheiro => Dinheiro.deCentavos(valor);

const mensal: CamposDoIntervalo = { unidade: 'meses', quantidade: 1 };
const somaDe = (p: Parcelamento): bigint => p.parcelas.reduce((s, x) => s + x.valor.centavos, 0n);

function motivo(acao: () => unknown): [string, unknown] {
  const erro = capturarRegra(acao);
  return [erro.codigo, erro.detalhes];
}

describe('Parcelamento em partes iguais: bordas (D50 a, D21, RN-06)', () => {
  it('RN-06: 360 parcelas mensais de 100000 → 277 × 359 e o resto na última; última vence 2056-12-31', () => {
    const p = iguais(100000n, 360, mensal);
    expect(p.parcelas).toHaveLength(MAXIMO_DE_PARCELAS);
    expect(p.parcelas.slice(0, -1).every((x) => x.valor.centavos === 277n)).toBe(true);
    expect(p.parcelas.at(-1)?.valor.centavos).toBe(100000n - 277n * 359n);
    expect(somaDe(p)).toBe(100000n);
    expect(p.parcelas.at(-1)?.vencimento.paraTexto()).toBe('2056-12-31');
    expect(p.parcelas.at(-1)?.numero).toBe(360);
    expect(p.parcelas[1]?.vencimento.paraTexto()).toBe('2027-02-28');
    expect(p.parcelas[2]?.vencimento.paraTexto()).toBe('2027-03-31');
  });

  it('360 parcelas de 365 em 365 dias: a última vence 1ª + 359 × 365 dias', () => {
    const p = iguais(36000n, 360, { unidade: 'dias', quantidade: 365 });
    expect(p.parcelas.at(-1)?.vencimento.paraTexto()).toBe('2385-11-05');
    expect(p.parcelas.map((x) => x.valor.centavos)).toEqual(Array<bigint>(360).fill(100n));
  });

  it('RN-06: 360 centavos em 360 → todas 1; 359 em 360 → parcela_sem_valor', () => {
    expect(somaDe(iguais(360n, 360, mensal))).toBe(360n);
    expect(motivo(() => iguais(359n, 360, mensal))).toEqual([
      'parcelamento_invalido',
      { motivo: 'parcela_sem_valor' },
    ]);
  });

  it.each([
    [0, 'quantidade_fora_da_faixa'],
    [361, 'quantidade_fora_da_faixa'],
    [-1, 'quantidade_fora_da_faixa'],
    [2.5, 'quantidade_fora_da_faixa'],
    [Number.NaN, 'quantidade_fora_da_faixa'],
  ])('quantidade %s → parcelamento_invalido (%s)', (quantidade, esperado) => {
    expect(motivo(() => iguais(10000n, quantidade, mensal))).toEqual([
      'parcelamento_invalido',
      { motivo: esperado },
    ]);
  });

  it('teto numeric(15,2): 9.999.999.999.999,99 aceito; 1 centavo a mais e zero recusados', () => {
    const p = iguais(TETO, 3, mensal);
    expect(somaDe(p)).toBe(TETO);
    expect(p.parcelas.map((x) => x.valor.centavos)).toEqual([
      333_333_333_333_333n,
      333_333_333_333_333n,
      333_333_333_333_333n,
    ]);
    expect(motivo(() => iguais(TETO + 1n, 3, mensal))).toEqual([
      'parcelamento_invalido',
      { motivo: 'total_fora_da_faixa' },
    ]);
    expect(motivo(() => iguais(0n, 1, mensal))).toEqual([
      'parcelamento_invalido',
      { motivo: 'total_fora_da_faixa' },
    ]);
    expect(motivo(() => iguais(-100n, 1, mensal))).toEqual([
      'parcelamento_invalido',
      { motivo: 'total_fora_da_faixa' },
    ]);
  });

  it.each([
    [{ unidade: 'dias', quantidade: 1 }, ['2027-01-31', '2027-02-01', '2027-02-02']],
    [{ unidade: 'dias', quantidade: 365 }, ['2027-01-31', '2028-01-31', '2029-01-30']],
    [{ unidade: 'meses', quantidade: 12 }, ['2027-01-31', '2028-01-31', '2029-01-31']],
    [{ unidade: 'meses', quantidade: 3 }, ['2027-01-31', '2027-04-30', '2027-07-31']],
  ] as const)('limites aceitos do intervalo %o', (intervalo, esperado) => {
    expect(iguais(300n, 3, intervalo).parcelas.map((x) => x.vencimento.paraTexto())).toEqual(esperado);
  });

  it.each([
    [{ unidade: 'dias', quantidade: 0 }],
    [{ unidade: 'dias', quantidade: 366 }],
    [{ unidade: 'meses', quantidade: 0 }],
    [{ unidade: 'meses', quantidade: 13 }],
    [{ unidade: 'meses', quantidade: 1.5 }],
    [{ unidade: 'dias', quantidade: -30 }],
  ] as const)('intervalo %o → parcelamento_invalido (intervalo_fora_da_faixa)', (intervalo) => {
    expect(motivo(() => iguais(300n, 3, intervalo))).toEqual([
      'parcelamento_invalido',
      { motivo: 'intervalo_fora_da_faixa' },
    ]);
  });

  it('vencimento que passaria de 9999-12-31 → data_invalida (400), não 500', () => {
    expect(() =>
      Parcelamento.emPartesIguais({
        total: centavos(300),
        quantidade: 3,
        primeiroVencimento: data('9999-11-30'),
        intervalo: mensal,
      }),
    ).toThrow(ErroValidacao);
  });
});

describe('Parcelamento manual: bordas (D50 a)', () => {
  const parcela = (valor: number, vencimento: string): ParcelaInformada => ({
    valor: centavos(valor),
    vencimento: data(vencimento),
  });

  it('datas fora de ordem: numera pela ordem do vencimento; soma = total; entrada intacta', () => {
    const informadas = [
      parcela(300, '2027-06-10'),
      parcela(100, '2027-01-10'),
      parcela(400, '2028-01-01'),
      parcela(200, '2027-03-31'),
    ];
    const p = Parcelamento.manual(informadas);
    expect(p.parcelas.map((x) => [x.numero, x.vencimento.paraTexto(), x.valor.centavos])).toEqual([
      [1, '2027-01-10', 100n],
      [2, '2027-03-31', 200n],
      [3, '2027-06-10', 300n],
      [4, '2028-01-01', 400n],
    ]);
    expect(p.total.centavos).toBe(1000n);
    expect(informadas.map((x) => x.valor.centavos)).toEqual([300n, 100n, 400n, 200n]);
  });

  it('vencimentos iguais mantêm a ordem informada (ordenação estável)', () => {
    const p = Parcelamento.manual([
      parcela(1, '2027-02-10'),
      parcela(2, '2027-02-10'),
      parcela(3, '2027-01-10'),
    ]);
    expect(p.parcelas.map((x) => [x.numero, x.valor.centavos])).toEqual([
      [1, 3n],
      [2, 1n],
      [3, 2n],
    ]);
  });

  it('360 parcelas aceitas; 361 recusadas', () => {
    const lista = (n: number): ParcelaInformada[] =>
      Array.from({ length: n }, (_, i) => ({
        valor: centavos(1),
        vencimento: data('2027-01-01').somarDias(n - i),
      }));
    const p = Parcelamento.manual(lista(360));
    expect(p.parcelas.map((x) => x.numero)).toEqual(Array.from({ length: 360 }, (_, i) => i + 1));
    expect(p.parcelas[0]?.vencimento.paraTexto()).toBe('2027-01-02');
    expect(motivo(() => Parcelamento.manual(lista(361)))).toEqual([
      'parcelamento_invalido',
      { motivo: 'quantidade_fora_da_faixa' },
    ]);
  });

  it('parcela negativa → parcela_sem_valor', () => {
    expect(
      motivo(() => Parcelamento.manual([parcela(500, '2027-01-10'), parcela(-1, '2027-02-10')])),
    ).toEqual(['parcelamento_invalido', { motivo: 'parcela_sem_valor' }]);
  });

  it('soma no teto numeric(15,2) aceita; 1 centavo acima → total_fora_da_faixa', () => {
    const metade = 499_999_999_999_999n;
    const informar = (ultima: bigint): ParcelaInformada[] => [
      { valor: grande(metade), vencimento: data('2027-01-10') },
      { valor: grande(ultima), vencimento: data('2027-02-10') },
    ];
    expect(Parcelamento.manual(informar(TETO - metade)).total.centavos).toBe(TETO);
    expect(motivo(() => Parcelamento.manual(informar(TETO - metade + 1n)))).toEqual([
      'parcelamento_invalido',
      { motivo: 'total_fora_da_faixa' },
    ]);
  });
});
