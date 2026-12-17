import { describe, expect, it } from 'vitest';
import { Dinheiro } from '../dinheiro.js';
import { Percentual } from '../percentual.js';

const centavos = (valor: bigint): Dinheiro => Dinheiro.deCentavos(valor);
const pct = (texto: string): Percentual => Percentual.deTexto(texto);

/** Oráculo: divisão exata em BigInt com meio-para-par, escrita aqui sem usar `aritmetica.ts`. */
function meioParaParExato(numerador: bigint, divisor: bigint): bigint {
  const quociente = numerador / divisor;
  const dobroDoResto = (numerador % divisor) * 2n;
  if (dobroDoResto > divisor) return quociente + 1n;
  if (dobroDoResto < divisor) return quociente;
  return quociente % 2n === 0n ? quociente : quociente + 1n;
}

/** centavos × unidades × dias ÷ (1.000.000 × período), uma rodada (D50 c). */
interface Entrada {
  readonly base: bigint;
  readonly percentual: string;
  readonly dias: number;
  readonly periodo: number;
}
function proRataExato({ base, percentual, dias, periodo }: Entrada): bigint {
  return meioParaParExato(base * pct(percentual).unidades * BigInt(dias), 1_000_000n * BigInt(periodo));
}

/** Gerador determinístico (LCG), para a amostra ser a mesma em toda execução. */
function geradorDeterministico(semente: number): () => number {
  let estado = semente;
  return () => {
    estado = (estado * 1_103_515_245 + 12_345) % 2_147_483_648;
    return estado / 2_147_483_648;
  };
}

describe('Dinheiro.aplicarProRata: uma rodada meio-para-par (D50 c, RN-06)', () => {
  it.each([
    ['RN-06: 33333 · 1% · 1/30 = 11,111 → 11', 33333n, '1', 1, 11n],
    ['RN-06: 4500 · 1% · 1/30 = 1,5 → 2 (par)', 4500n, '1', 1, 2n],
    ['RN-06: 7500 · 1% · 1/30 = 2,5 → 2 (par)', 7500n, '1', 1, 2n],
    ['RN-06: 10500 · 1% · 1/30 = 3,5 → 4 (par)', 10500n, '1', 1, 4n],
    ['RN-06: 1500 · 1% · 1/30 = 0,5 → 0 (par)', 1500n, '1', 1, 0n],
    ['RN-06: 1501 · 1% · 1/30 = 0,5003 → 1', 1501n, '1', 1, 1n],
    ['100000 · 100% · 30/30 = 100000', 100000n, '100', 30, 100000n],
    ['100000 · 100% · 1/30 = 3333,33 → 3333', 100000n, '100', 1, 3333n],
    ['100000 · 0,0001% · 1/30 → 0', 100000n, '0.0001', 1, 0n],
    ['qualquer base · 0 dias = 0', 999_999_999_999_999n, '100', 0, 0n],
    ['qualquer base · 0% = 0', 999_999_999_999_999n, '0', 3650, 0n],
  ])('%s', (...[, base, percentual, dias, esperado]) => {
    expect(centavos(base).aplicarProRata(pct(percentual), dias, 30).centavos).toBe(esperado);
  });

  it('teto numeric(15,2) × 999,9999% × 36500 dias não perde precisão (bigint)', () => {
    const base = 999_999_999_999_999n;
    const resultado = centavos(base).aplicarProRata(pct('999.9999'), 36500, 30);
    expect(resultado.centavos).toBe(proRataExato({ base, percentual: '999.9999', dias: 36500, periodo: 30 }));
  });

  it('não arredonda duas vezes: difere de multiplicar() e depois dividir por 30 quando a 1ª rodada distorce', () => {
    // 1% de 250 = 2,5 → 2; 2 × 45/30 = 3. Uma rodada: 250 × 1% × 45/30 = 3,75 → 4.
    expect(centavos(250n).aplicarProRata(pct('1'), 45, 30).centavos).toBe(4n);
    const duasRodadas = meioParaParExato(centavos(250n).multiplicar(pct('1')).centavos * 45n, 30n);
    expect(duasRodadas).toBe(3n);
  });

  it('propriedade: igual ao cálculo exato em BigInt em 3000 entradas sorteadas', () => {
    const sortear = geradorDeterministico(1612);
    const casos = Array.from({ length: 3000 }, () => ({
      base: BigInt(Math.floor(sortear() * 1e12)),
      percentual: `${String(Math.floor(sortear() * 101))}.${String(Math.floor(sortear() * 10000)).padStart(4, '0')}`,
      dias: Math.floor(sortear() * 4000),
      periodo: 1 + Math.floor(sortear() * 365),
    }));
    const divergentes = casos.filter(
      ({ base, percentual, dias, periodo }) =>
        centavos(base).aplicarProRata(pct(percentual), dias, periodo).centavos !==
        proRataExato({ base, percentual, dias, periodo }),
    );
    expect(divergentes).toEqual([]);
  });

  it('propriedade: os empates exatos (resto = metade) vão ao par', () => {
    // base × 1% × 1/30 = base / 3000: base = 3000·q + 1500 dá meio exato.
    const empates = Array.from({ length: 200 }, (_, q) => BigInt(3000 * q + 1500));
    const errados = empates.filter((base) => {
      const resultado = centavos(base).aplicarProRata(pct('1'), 1, 30).centavos;
      return (
        resultado % 2n !== 0n || resultado !== proRataExato({ base, percentual: '1', dias: 1, periodo: 30 })
      );
    });
    expect(errados).toEqual([]);
  });

  it('é imutável: devolve outra instância e não muda a base', () => {
    const base = centavos(100000n);
    const juros = base.aplicarProRata(pct('1'), 45, 30);
    expect(juros).not.toBe(base);
    expect(base.centavos).toBe(100000n);
  });

  it.each([
    ['dias negativos', -1, 30],
    ['dias fracionados', 1.5, 30],
    ['dias NaN', Number.NaN, 30],
    ['período zero', 1, 0],
    ['período negativo', 1, -30],
    ['período fracionado', 1, 30.5],
  ])('%s → Error (erro de programação, 500)', (_, dias, periodo) => {
    expect(() => centavos(100n).aplicarProRata(pct('1'), dias, periodo)).toThrow(Error);
  });
});
