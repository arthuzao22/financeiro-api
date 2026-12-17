import { describe, expect, it } from 'vitest';
import { camposDoDiaJuliano, diaJuliano, diasNoMes, MESES_NO_ANO } from '../calendario.js';
import { DataDeNegocio } from '../data-de-negocio.js';
import { esperarErro } from './capturar-erro.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);

/** Oráculo independente: dia juliano por `Date` em UTC (vale de 0001 a 9999 com setUTCFullYear). */
const MS_POR_DIA = 86_400_000;
const DIA_JULIANO_DE_1970_01_01 = 2_440_588;
function julianoPorDate(ano: number, mes: number, dia: number): number {
  const instante = new Date(0);
  instante.setUTCFullYear(ano, mes - 1, dia);
  return Math.round(instante.getTime() / MS_POR_DIA) + DIA_JULIANO_DE_1970_01_01;
}

/** O algoritmo antigo de `somarDias` (dia a dia), reescrito aqui como oráculo. */
interface Campos {
  ano: number;
  mes: number;
  dia: number;
}
function diaSeguinte({ ano, mes, dia }: Campos): Campos {
  if (dia < diasNoMes(ano, mes)) return { ano, mes, dia: dia + 1 };
  if (mes < MESES_NO_ANO) return { ano, mes: mes + 1, dia: 1 };
  return { ano: ano + 1, mes: 1, dia: 1 };
}
function diaAnterior({ ano, mes, dia }: Campos): Campos {
  if (dia > 1) return { ano, mes, dia: dia - 1 };
  if (mes > 1) return { ano, mes: mes - 1, dia: diasNoMes(ano, mes - 1) };
  return { ano: ano - 1, mes: MESES_NO_ANO, dia: diasNoMes(ano - 1, MESES_NO_ANO) };
}
function somarDiasDiaADia(inicio: DataDeNegocio, dias: number): string {
  const passo = dias > 0 ? diaSeguinte : diaAnterior;
  let campos: Campos = { ano: inicio.ano, mes: inicio.mes, dia: inicio.dia };
  for (let i = 0; i < Math.abs(dias); i += 1) campos = passo(campos);
  return DataDeNegocio.deCampos(campos.ano, campos.mes, campos.dia).paraTexto();
}

/** Gerador pseudoaleatório determinístico (LCG): mesma amostra em toda execução. */
function geradorDeterministico(semente: number): () => number {
  let estado = semente;
  return () => {
    estado = (estado * 1_103_515_245 + 12_345) % 2_147_483_648;
    return estado / 2_147_483_648;
  };
}

describe('calendario.diaJuliano: bordas (proléptico gregoriano, inteiros)', () => {
  it.each([
    [1, 1, 1, 1_721_426],
    [9999, 12, 31, 5_373_484],
    [2000, 1, 1, 2_451_545],
    [1970, 1, 1, 2_440_588],
    [2000, 2, 29, 2_451_604],
    [1900, 2, 28, 2_415_079],
    [1900, 3, 1, 2_415_080],
    [2028, 2, 29, julianoPorDate(2028, 2, 29)],
    [2026, 12, 16, julianoPorDate(2026, 12, 16)],
  ])('%i-%i-%i → %i', (...[ano, mes, dia, esperado]) => {
    expect(diaJuliano({ ano, mes, dia })).toBe(esperado);
    expect(diaJuliano({ ano, mes, dia })).toBe(julianoPorDate(ano, mes, dia));
  });

  it('1900 não é bissexto (28/02 → 01/03 é 1 dia); 2000 é (28/02 → 29/02 → 01/03)', () => {
    expect(diaJuliano({ ano: 1900, mes: 3, dia: 1 }) - diaJuliano({ ano: 1900, mes: 2, dia: 28 })).toBe(1);
    expect(diaJuliano({ ano: 2000, mes: 3, dia: 1 }) - diaJuliano({ ano: 2000, mes: 2, dia: 28 })).toBe(2);
    expect(data('1900-02-28').somarDias(1).paraTexto()).toBe('1900-03-01');
    expect(data('2000-02-28').somarDias(1).paraTexto()).toBe('2000-02-29');
    expect(data('2100-03-01').somarDias(-1).paraTexto()).toBe('2100-02-28');
    expect(data('2400-03-01').somarDias(-1).paraTexto()).toBe('2400-02-29');
  });

  it('camposDoDiaJuliano é o inverso exato em todos os dias de 1899 a 2101 e nas pontas da faixa', () => {
    const inicio = diaJuliano({ ano: 1899, mes: 1, dia: 1 });
    const fim = diaJuliano({ ano: 2101, mes: 12, dia: 31 });
    const pontas = [1_721_426, 1_721_427, 5_373_483, 5_373_484];
    const numeros = [...Array.from({ length: fim - inicio + 1 }, (_, i) => inicio + i), ...pontas];
    const divergentes = numeros.filter((numero) => diaJuliano(camposDoDiaJuliano(numero)) !== numero);
    expect(divergentes).toEqual([]);
  });

  it('o inverso devolve campos válidos (mês 1..12, dia dentro do mês)', () => {
    const sortear = geradorDeterministico(7);
    const invalidos = Array.from({ length: 5000 }, () => 1_721_426 + Math.floor(sortear() * 3_652_059))
      .map((numero) => camposDoDiaJuliano(numero))
      .filter(({ ano, mes, dia }) => dia < 1 || dia > diasNoMes(ano, mes));
    expect(invalidos).toEqual([]);
  });
});

describe('DataDeNegocio.somarDias por dia juliano', () => {
  it('atravessa a faixa inteira nos dois sentidos', () => {
    expect(data('0001-01-01').somarDias(3_652_058).paraTexto()).toBe('9999-12-31');
    expect(data('9999-12-31').somarDias(-3_652_058).paraTexto()).toBe('0001-01-01');
    expect(
      data('2000-07-03')
        .somarDias(-julianoPorDate(2000, 7, 3) + 1_721_426)
        .paraTexto(),
    ).toBe('0001-01-01');
  });

  it('salto grande além da faixa ou não seguro → data_invalida (400)', () => {
    esperarErro(() => data('0001-01-01').somarDias(3_652_059), 'data_invalida');
    esperarErro(() => data('9999-12-31').somarDias(-3_652_059), 'data_invalida');
    esperarErro(() => data('2026-12-16').somarDias(Number.MAX_SAFE_INTEGER), 'data_invalida');
    esperarErro(() => data('2026-12-16').somarDias(Number.MAX_SAFE_INTEGER + 2), 'data_invalida');
    esperarErro(() => data('2026-12-16').somarDias(Number.NaN), 'data_invalida');
    esperarErro(() => data('2026-12-16').somarDias(Number.POSITIVE_INFINITY), 'data_invalida');
  });

  it('propriedade: dá o mesmo que o algoritmo antigo dia a dia (amostra de 400 pares)', () => {
    const sortear = geradorDeterministico(2026);
    const divergencias = Array.from({ length: 400 }, () => {
      const ano = 1 + Math.floor(sortear() * 9998);
      const mes = 1 + Math.floor(sortear() * 12);
      const dia = 1 + Math.floor(sortear() * diasNoMes(ano, mes));
      const dias = Math.floor(sortear() * 3001) - 1500;
      return { inicio: DataDeNegocio.deCampos(ano, mes, dia), dias };
    })
      .filter(({ inicio, dias }) => {
        const chegada = julianoPorDate(inicio.ano, inicio.mes, inicio.dia) + dias;
        return chegada >= 1_721_426 && chegada <= 5_373_484;
      })
      .filter(({ inicio, dias }) => inicio.somarDias(dias).paraTexto() !== somarDiasDiaADia(inicio, dias));
    expect(divergencias).toEqual([]);
  });

  it('propriedade: somarDias(n) e depois somarDias(−n) volta à data; diasAte devolve n', () => {
    const sortear = geradorDeterministico(31);
    const falhas = Array.from({ length: 1000 }, () => {
      const inicio = DataDeNegocio.deCampos(
        1900 + Math.floor(sortear() * 300),
        1 + Math.floor(sortear() * 12),
        1,
      );
      return { inicio, dias: Math.floor(sortear() * 200_001) - 100_000 };
    }).filter(({ inicio, dias }) => {
      const chegada = inicio.somarDias(dias);
      return !chegada.somarDias(-dias).igual(inicio) || inicio.diasAte(chegada) !== dias;
    });
    expect(falhas).toEqual([]);
  });
});

describe('DataDeNegocio.diasAte', () => {
  it.each([
    ['2027-03-10', '2027-03-10', 0],
    ['2027-03-10', '2027-03-09', -1],
    ['2028-03-01', '2028-02-28', -2],
    ['2027-03-01', '2027-02-28', -1],
    ['2000-01-01', '1900-01-01', -36_524],
    ['9999-12-31', '0001-01-01', -3_652_058],
    ['0001-01-01', '9999-12-31', 3_652_058],
  ])('%s → %s = %i', (de, ate, esperado) => {
    expect(data(de).diasAte(data(ate))).toBe(esperado);
  });

  it('é antissimétrico numa amostra ampla', () => {
    const sortear = geradorDeterministico(99);
    const datas = Array.from({ length: 200 }, () =>
      DataDeNegocio.deCampos(1 + Math.floor(sortear() * 9998), 1 + Math.floor(sortear() * 12), 1),
    );
    const falhas = datas.filter((a, i) => {
      const b = datas[(i + 1) % datas.length] ?? a;
      const esperado = julianoPorDate(b.ano, b.mes, b.dia) - julianoPorDate(a.ano, a.mes, a.dia);
      return a.diasAte(b) !== esperado || b.diasAte(a) !== -esperado;
    });
    expect(falhas).toEqual([]);
  });
});

describe('DataDeNegocio.somarMeses: dia 31 e fevereiro (D50 a)', () => {
  it.each([
    ['2027-01-31', 1, '2027-02-28'],
    ['2028-01-31', 1, '2028-02-29'],
    ['2100-01-31', 1, '2100-02-28'],
    ['2000-01-31', 1, '2000-02-29'],
    ['2027-03-31', -1, '2027-02-28'],
    ['2028-03-31', -1, '2028-02-29'],
    ['2028-02-29', 12, '2029-02-28'],
    ['2028-02-29', 48, '2032-02-29'],
    ['2027-12-31', 1, '2028-01-31'],
    ['2027-12-15', 13, '2029-01-15'],
    ['2027-01-15', -13, '2025-12-15'],
    ['2027-08-31', 1, '2027-09-30'],
    ['2027-05-31', 0, '2027-05-31'],
    ['9999-11-30', 1, '9999-12-30'],
    ['0001-02-28', -1, '0001-01-28'],
  ])('%s %+d meses → %s', (texto, meses, esperado) => {
    expect(data(texto).somarMeses(meses).paraTexto()).toBe(esperado);
  });

  it('sempre a partir da 1ª: 31/01 + 2 = 31/03 (não 28/03)', () => {
    expect(data('2027-01-31').somarMeses(2).paraTexto()).toBe('2027-03-31');
    expect(data('2027-01-31').somarMeses(1).somarMeses(1).paraTexto()).toBe('2027-03-28');
  });

  it('fora da faixa ou fracionado → data_invalida (400)', () => {
    esperarErro(() => data('9999-12-31').somarMeses(1), 'data_invalida');
    esperarErro(() => data('0001-01-31').somarMeses(-1), 'data_invalida');
    esperarErro(() => data('2027-01-31').somarMeses(0.5), 'data_invalida');
    esperarErro(() => data('2027-01-31').somarMeses(Number.NaN), 'data_invalida');
  });
});

describe('DataDeNegocio.diaDaSemana', () => {
  it.each([
    ['0001-01-01', 'segunda'],
    ['9999-12-31', 'sexta'],
    ['2000-02-29', 'terca'],
    ['1900-02-28', 'quarta'],
    ['1900-03-01', 'quinta'],
    ['2027-05-14', 'sexta'],
  ])('%s → %s', (texto, esperado) => {
    expect(data(texto).diaDaSemana()).toBe(esperado);
  });

  it('confere com Date.getUTCDay numa amostra ampla', () => {
    const nomes = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
    const sortear = geradorDeterministico(5);
    const falhas = Array.from({ length: 2000 }, () =>
      DataDeNegocio.deCampos(
        1 + Math.floor(sortear() * 9998),
        1 + Math.floor(sortear() * 12),
        1 + Math.floor(sortear() * 28),
      ),
    ).filter((d) => {
      const instante = new Date(0);
      instante.setUTCFullYear(d.ano, d.mes - 1, d.dia);
      return d.diaDaSemana() !== nomes[instante.getUTCDay()];
    });
    expect(falhas).toEqual([]);
  });
});
