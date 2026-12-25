import { describe, expect, it } from 'vitest';
import { capturarRegra, centavos, data } from '../../titulos/__tests__/apoio.js';
import { Baixa, valorPagoDa } from '../baixa.js';

const HOJE = data('2027-03-31');

interface Entrada {
  readonly pago: number;
  readonly multa?: number;
  readonly juros?: number;
  readonly desconto?: number;
  readonly baixado?: number;
  readonly em?: string;
}

/** Parcela de R$ 1.000,00. */
function baixar(entrada: Entrada): Baixa {
  const { pago, multa = 0, juros = 0, desconto = 0, baixado = 0, em = '2027-03-01' } = entrada;
  const encargos = { multa: centavos(multa), juros: centavos(juros), desconto: centavos(desconto) };
  const parcela = { valor: centavos(100000), valorBaixado: centavos(baixado) };
  return Baixa.registrar(parcela, { valorPago: centavos(pago), encargos, data: data(em) }, HOJE);
}

describe('Baixa (RN-13)', () => {
  it.each<[string, Entrada, [principal: number, baixado: number, situacao: string]]>([
    ['B01 quita', { pago: 100000 }, [100000, 100000, 'liquidada']],
    ['B02 parcial', { pago: 40000 }, [40000, 40000, 'parcial']],
    ['B03 o resto', { pago: 60000, baixado: 40000 }, [60000, 100000, 'liquidada']],
    ['B07 um centavo de principal', { pago: 2334, multa: 2000, juros: 333 }, [1, 1, 'parcial']],
    ['B08 desconto de quase tudo', { pago: 1, desconto: 99999 }, [100000, 100000, 'liquidada']],
    ['D01 desconto', { pago: 95000, desconto: 5000 }, [100000, 100000, 'liquidada']],
    ['D03 desconto na parcial', { pago: 45000, desconto: 5000 }, [50000, 50000, 'parcial']],
    ['T01 com encargos', { pago: 104333, multa: 2000, juros: 2333 }, [100000, 100000, 'liquidada']],
    ['B10 paga hoje', { pago: 100000, em: '2027-03-31' }, [100000, 100000, 'liquidada']],
  ])('%s', (_caso, entrada, [principal, baixado, situacao]) => {
    const baixa = baixar(entrada);
    expect(baixa.alocacao.principal.centavos).toBe(BigInt(principal));
    expect(baixa.valorBaixado.centavos).toBe(BigInt(baixado));
    expect(baixa.situacao).toBe(situacao);
    const { principal: p, multa, juros, desconto } = baixa.alocacao;
    expect(p.somar(multa).somar(juros).subtrair(desconto).igual(baixa.valorPago)).toBe(true);
  });

  it.each<[string, Entrada, { codigo: string; detalhes: object }]>([
    [
      'B04',
      { pago: 60001, baixado: 40000 },
      { codigo: 'baixa_acima_do_saldo', detalhes: { saldo: '600.00' } },
    ],
    [
      'encargo não informado',
      { pago: 102333 },
      { codigo: 'baixa_acima_do_saldo', detalhes: { saldo: '1000.00' } },
    ],
    [
      'já liquidada',
      { pago: 1, baixado: 100000 },
      { codigo: 'baixa_acima_do_saldo', detalhes: { saldo: '0.00' } },
    ],
    [
      'B05 só encargos',
      { pago: 2333, multa: 2000, juros: 333 },
      { codigo: 'baixa_sem_principal', detalhes: {} },
    ],
    ['B06 menos que os juros', { pago: 1000, juros: 2000 }, { codigo: 'baixa_sem_principal', detalhes: {} }],
    ['nada', { pago: 0 }, { codigo: 'baixa_sem_principal', detalhes: {} }],
    [
      'B09',
      { pago: 2000, juros: 2000, desconto: 100000 },
      { codigo: 'desconto_acima_do_principal', detalhes: {} },
    ],
    [
      'B10 amanhã',
      { pago: 100000, em: '2027-04-01' },
      { codigo: 'data_efetiva_futura', detalhes: { hoje: '2027-03-31' } },
    ],
    [
      'a data vem antes',
      { pago: 0, em: '2027-04-01' },
      { codigo: 'data_efetiva_futura', detalhes: { hoje: '2027-03-31' } },
    ],
  ])('recusa: %s', (_caso, entrada, recusa) => {
    expect(capturarRegra(() => baixar(entrada))).toMatchObject(recusa);
  });

  it.each<Entrada>([{ pago: -1 }, { pago: 1, multa: -1 }, { pago: 1, juros: -1 }, { pago: 1, desconto: -1 }])(
    'valor negativo é erro de programação: %o',
    (entrada) => {
      expect(() => baixar(entrada)).toThrow('valor negativo');
    },
  );
});

describe('valorPagoDa (RN-13 ao contrário)', () => {
  it.each<Entrada>([
    { pago: 100000 },
    { pago: 2334, multa: 2000, juros: 333 },
    { pago: 1, desconto: 99999 },
    { pago: 52323, multa: 2000, juros: 333, desconto: 1010 },
  ])('a alocação devolve o valor pago: %o', (entrada) => {
    expect(valorPagoDa(baixar(entrada).alocacao).paraDecimal()).toBe(centavos(entrada.pago).paraDecimal());
  });
});
