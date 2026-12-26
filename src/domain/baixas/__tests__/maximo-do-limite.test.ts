// S6.5b2 · `maximoPara` em cada limite: a tabela do parecer, em centavos, e a equivalência com `conferir`.
import { describe, expect, it } from 'vitest';
import { MARKETING, regra, titulo } from '../../aprovacoes/__tests__/apoio.js';
import { CRITERIO_DE_VALOR, CRITERIOS_SEM_VALOR } from '../../aprovacoes/criterios-da-regra.js';
import { FaixasDeAprovacao } from '../../aprovacoes/faixas-de-aprovacao.js';
import { centavos, data, pct } from '../../titulos/__tests__/apoio.js';
import { RegraDeEncargos } from '../../titulos/regra-de-encargos.js';
import type { BaixaDaParcela } from '../baixa-da-parcela.js';
import { encargosSugeridos } from '../baixa-sugerida.js';
import { LimiteComTeto } from '../limite-com-teto.js';
import { limiteNaPrevia, SEM_LIMITE, type LimiteDeEncargos } from '../limite-de-encargos.js';
import { LimiteDoAprovado } from '../limite-do-aprovado.js';
import { LimiteSemAprovacao } from '../limite-sem-aprovacao.js';
import { ToleranciaDeBaixa } from '../tolerancia-de-baixa.js';

const VENCIMENTO = '2027-03-01';
const DIA_11 = '2027-03-11';
const DIA_21 = '2027-03-21';
const DIA_31 = '2027-03-31';
const R1 = 500000;

interface Encargos {
  readonly multa?: string;
  readonly juros?: string;
}

interface Cena extends Encargos {
  /** Do título; no aprovado, da parcela. */
  readonly valor: number;
  /** Padrão: o título inteiro. */
  readonly parcela?: number;
  /** Sem ele, sem o `LimiteComTeto`. */
  readonly teto?: number;
}

interface NaoAprovada extends Cena {
  /** Os valores mínimos das regras. */
  readonly regras?: readonly number[];
  readonly outras?: number;
  readonly cobertos?: number;
}

const DOIS_E_UM = { multa: '2', juros: '1' } as const;

const baixa = (principal: number, encargos: number, em = DIA_11): BaixaDaParcela => ({
  principal: centavos(principal),
  multa: centavos(encargos),
  juros: centavos(0),
  data: data(em),
});

const encargosDe = ({ multa = '0', juros = '0' }: Encargos): RegraDeEncargos =>
  RegraDeEncargos.de({
    multa: pct(multa),
    jurosAoMes: pct(juros),
    desconto: centavos(0),
    descontoAte: null,
  });

const toleranciaDe = (cena: Cena): ToleranciaDeBaixa =>
  ToleranciaDeBaixa.da({
    valor: centavos(cena.parcela ?? cena.valor),
    vencimento: data(VENCIMENTO),
    encargos: encargosDe(cena),
  });

const comTeto = (limite: LimiteDeEncargos, teto: number | undefined): LimiteDeEncargos =>
  teto === undefined ? limite : new LimiteComTeto(limite, centavos(teto));

const aprovado = (cena: Cena): LimiteDeEncargos =>
  comTeto(new LimiteDoAprovado(toleranciaDe(cena)), cena.teto);

const faixas = new FaixasDeAprovacao(CRITERIOS_SEM_VALOR, CRITERIO_DE_VALOR);

function semAprovacao(cena: NaoAprovada): LimiteDeEncargos {
  const { valor, regras = [R1], outras = 0, cobertos = 0, teto } = cena;
  const limite = new LimiteSemAprovacao({
    valorDoTitulo: centavos(valor),
    encargosDasOutras: { contam: centavos(outras), cobertos: centavos(cobertos) },
    faixas: faixas.doTitulo(
      titulo(valor),
      regras.map((minimo) => regra({ valorMinimo: centavos(minimo) })),
    ),
    tolerancia: toleranciaDe(cena),
  });
  return comTeto(limite, teto);
}

/** A baixa que se quer fazer, ainda sem encargo. */
interface Pagamento {
  readonly principal: number;
  readonly em?: string;
  readonly anteriores?: readonly BaixaDaParcela[];
}

function maximoDe(limite: LimiteDeEncargos, { principal, em = DIA_11, anteriores = [] }: Pagamento): unknown {
  return limite.maximoPara(anteriores, { principal: centavos(principal), data: data(em) })?.centavos ?? null;
}

/** [limite, informado, excesso, total com encargos], ou `null` = passa. */
function recusaCom(
  limite: LimiteDeEncargos,
  { principal, em, anteriores = [] }: Pagamento,
  encargos: number,
): readonly (bigint | null)[] | null {
  const acima = limite.conferir(anteriores, baixa(principal, encargos, em));
  if (acima === null) return null;
  const { informado, excesso, totalComEncargos } = acima;
  return [acima.limite.centavos, informado.centavos, excesso.centavos, totalComEncargos?.centavos ?? null];
}

type Caso = readonly [
  nome: string,
  limite: LimiteDeEncargos,
  pagamento: Pagamento,
  maximo: number,
  umCentavoAcima: readonly (bigint | null)[],
];

function conferirCaso([, limite, pagamento, maximo, umCentavoAcima]: Caso): void {
  expect(maximoDe(limite, pagamento)).toBe(BigInt(maximo));
  if (maximo > 0) expect(recusaCom(limite, pagamento, maximo)).toBeNull();
  expect(recusaCom(limite, pagamento, maximo + 1)).toEqual(umCentavoAcima);
}

const T: Cena = { valor: 100000, ...DOIS_E_UM };
const SEM_REGRA: Cena = { valor: 100000 };

describe('título aprovado (D69, D72 a)', () => {
  it.each<Caso>([
    ['A1', aprovado(T), { principal: 100000 }, 4333, [4333n, 4334n, 1n, null]],
    ['A2', aprovado(T), { principal: 40000 }, 1733, [1733n, 1734n, 1n, null]],
    [
      'A3',
      aprovado(T),
      { principal: 60000, em: DIA_21, anteriores: [baixa(40000, 1733)] },
      2800,
      [4533n, 4534n, 1n, null],
    ],
    [
      'A4: só o previsto',
      aprovado(T),
      { principal: 10000, anteriores: [baixa(10000, 2233)] },
      233,
      [866n, 2467n, 1601n, null],
    ],
    [
      'A5: zero',
      aprovado(SEM_REGRA),
      { principal: 10000, anteriores: [baixa(10000, 2000)] },
      0,
      [400n, 2001n, 1601n, null],
    ],
    [
      'A6: os R$ 50,00',
      aprovado({ valor: 400000 }),
      { principal: 200000, anteriores: [baixa(200000, 4000)] },
      1000,
      [5000n, 5001n, 1n, null],
    ],
    ['A7: 25 centavos', aprovado(SEM_REGRA), { principal: 25 }, 0, [0n, 1n, 1n, null]],
    ['A7: 26 centavos', aprovado(SEM_REGRA), { principal: 26 }, 1, [1n, 2n, 1n, null]],
    [
      'T1: o resto do teto',
      aprovado({ ...T, teto: 6000 }),
      { principal: 60000, anteriores: [baixa(40000, 1700)] },
      4300,
      [6000n, 6001n, 1n, null],
    ],
    [
      'T2: o maior, não a soma',
      aprovado({ ...T, teto: 4400 }),
      { principal: 100000, em: DIA_31 },
      5000,
      [5000n, 5001n, 1n, null],
    ],
    [
      'T3: teto gasto, o previsto',
      aprovado({ ...T, teto: 6000 }),
      { principal: 60000, em: DIA_21, anteriores: [baixa(40000, 6000)] },
      1600,
      [6000n, 7601n, 1601n, null],
    ],
  ])('%s', (...caso) => {
    conferirCaso(caso);
  });
});

const S1: NaoAprovada = { valor: 499000, ...DOIS_E_UM };
const DOZE: NaoAprovada = { valor: 120000, parcela: 10000 };
const F1: NaoAprovada = { valor: 600000, multa: '2' };
const F2: NaoAprovada = { valor: 999000, regras: [R1, 1000000] };
const F3: NaoAprovada = { valor: 600000, parcela: 100000, regras: [R1, 602000], ...DOIS_E_UM };
const F4: NaoAprovada = { ...F3, regras: [R1, 602400] };
const DEPOIS_DO_ESTORNO: Pagamento = { principal: 10000, anteriores: [baixa(10000, 2233)] };
const C4: NaoAprovada = { valor: 499000, multa: '2', teto: 5000 };
const RESTO_DO_C4: Pagamento = { principal: 200000, anteriores: [baixa(299000, 5000)] };

describe('título que não passou por aprovação (D75)', () => {
  it.each<Caso>([
    ['S1', semAprovacao(S1), { principal: 499000 }, 999, [999n, 1000n, 1n, 500000n]],
    [
      'S1b: igual com outro principal',
      semAprovacao(S1),
      { principal: 100000 },
      999,
      [999n, 1000n, 1n, 500000n],
    ],
    [
      'S2: baixa anterior',
      semAprovacao(DOZE),
      { principal: 5000, anteriores: [baixa(5000, 200000)] },
      179999,
      [379999n, 380000n, 1n, 500000n],
    ],
    [
      'S3: outras parcelas',
      semAprovacao({ ...DOZE, outras: 200000 }),
      { principal: 10000 },
      179999,
      [179999n, 180000n, 1n, 500000n],
    ],
    [
      'S4: as outras já alcançaram',
      semAprovacao({ ...DOZE, outras: 5000000 }),
      { principal: 10000 },
      0,
      [0n, 1n, 1n, 5120001n],
    ],
    [
      'S4b: as outras cobertas por teto',
      semAprovacao({ ...DOZE, cobertos: 5000000 }),
      { principal: 10000 },
      379999,
      [379999n, 380000n, 1n, 5500000n],
    ],
    ['S5', semAprovacao({ valor: 499999 }), { principal: 499999 }, 0, [0n, 1n, 1n, 500000n]],
    [
      'S7: pago antes da regra',
      semAprovacao({ valor: 499000 }),
      { principal: 399000, anteriores: [baixa(100000, 2000)] },
      0,
      [999n, 2001n, 1002n, 501001n],
    ],
    ['F1: já na faixa', semAprovacao(F1), { principal: 600000 }, 17000, [17000n, 17001n, 1n, 617001n]],
    ['F1b: principal menor', semAprovacao(F1), { principal: 100000 }, 4000, [4000n, 4001n, 1n, 604001n]],
    ['F2: as duas condições', semAprovacao(F2), { principal: 999000 }, 999, [999n, 1000n, 1n, 1000000n]],
    [
      'F3: o previsto não vence a faixa',
      semAprovacao(F3),
      DEPOIS_DO_ESTORNO,
      0,
      [1999n, 2234n, 235n, 602234n],
    ],
    ['F4', semAprovacao(F4), DEPOIS_DO_ESTORNO, 166, [2399n, 2400n, 1n, 602400n]],
    [
      'C1: o teto',
      semAprovacao({ valor: 499000, teto: 5000 }),
      { principal: 499000 },
      5000,
      [5000n, 5001n, 1n, 504001n],
    ],
    [
      'C2: o resto do teto',
      semAprovacao({ ...DOZE, teto: 5000000 }),
      { principal: 5000, anteriores: [baixa(5000, 200000)] },
      4800000,
      [5000000n, 5000001n, 1n, 5120001n],
    ],
    ['C3', semAprovacao({ ...F2, teto: 3000 }), { principal: 999000 }, 3000, [3000n, 3001n, 1n, 1002001n]],
    ['C4: teto gasto', semAprovacao(C4), RESTO_DO_C4, 0, [5000n, 5001n, 1n, 504001n]],
    [
      'C5: teto menor',
      semAprovacao({ ...F1, teto: 3000 }),
      { principal: 600000 },
      17000,
      [17000n, 17001n, 1n, 617001n],
    ],
  ])('%s', (...caso) => {
    conferirCaso(caso);
  });

  it('F4: com 234 as duas condições recusam, e o limite é o menor', () => {
    expect(recusaCom(semAprovacao(F4), DEPOIS_DO_ESTORNO, 234)).toEqual([866n, 2467n, 1601n, 602467n]);
  });

  it('S6: nenhuma regra alcança → null, com ou sem teto; a receber, também', () => {
    const deMarketing = regra({ valorMinimo: centavos(R1), categoriaIds: [MARKETING] });
    const limite = new LimiteSemAprovacao({
      valorDoTitulo: centavos(499000),
      encargosDasOutras: { contam: centavos(0), cobertos: centavos(0) },
      faixas: faixas.doTitulo(titulo(499000), [deMarketing]),
      tolerancia: toleranciaDe(S1),
    });
    const semRegra = semAprovacao({ ...S1, regras: [], teto: 100 });
    for (const livre of [limite, semRegra, SEM_LIMITE]) {
      expect(maximoDe(livre, { principal: 499000 })).toBeNull();
      expect(recusaCom(livre, { principal: 499000 }, 5000000)).toBeNull();
      expect(limiteNaPrevia(livre, [], baixa(499000, 5000000))).toBeNull();
    }
  });
});

describe('limiteNaPrevia', () => {
  /** [maximo, recusa] com os encargos que a regra da parcela sugere. */
  function comOSugerido(cena: NaoAprovada, pagamento: Pagamento): unknown {
    const { principal, em = DIA_11, anteriores = [] } = pagamento;
    const pago = anteriores.reduce((soma, outra) => soma.somar(outra.principal), centavos(0));
    const parcela = {
      valor: centavos(cena.parcela ?? cena.valor),
      valorBaixado: pago,
      vencimento: data(VENCIMENTO),
      encargos: encargosDe(cena),
    };
    const daBaixa = { principal: centavos(principal), data: data(em) };
    const atual = { ...daBaixa, ...encargosSugeridos(parcela, daBaixa) };
    const { maximo, acima } = limiteNaPrevia(semAprovacao(cena), anteriores, atual) ?? {};
    const { limite, informado, excesso, totalComEncargos } = acima ?? {};
    return [maximo, limite, informado, excesso, totalComEncargos].map((valor) => valor?.centavos ?? null);
  }

  it.each<[string, NaoAprovada, Pagamento, readonly bigint[]]>([
    ['S1', S1, { principal: 499000 }, [999n, 999n, 11643n, 10644n, 510643n]],
    ['S1b', S1, { principal: 100000 }, [999n, 999n, 2333n, 1334n, 501333n]],
    ['C4', C4, RESTO_DO_C4, [0n, 5000n, 9000n, 4000n, 508000n]],
  ])('%s: o sugerido passa do limite', (...caso) => {
    const [, cena, pagamento, esperado] = caso;
    expect(comOSugerido(cena, pagamento)).toEqual(esperado);
  });

  it('S4 sem encargo: maximo zero e nada acima, sem chamar conferir', () => {
    const limite = semAprovacao({ ...DOZE, outras: 5000000 });
    const semEncargo = baixa(10000, 0);
    expect(limite.conferir([], semEncargo)).not.toBeNull();
    expect(limiteNaPrevia(limite, [], semEncargo)).toEqual({ maximo: centavos(0), acima: null });
  });

  it('dentro do limite: só o maximo', () => {
    expect(limiteNaPrevia(aprovado(T), [], baixa(100000, 4333))).toEqual({
      maximo: centavos(4333),
      acima: null,
    });
  });
});

/** Sorteio repetível (gerador congruente linear): a falha aparece sempre no mesmo caso. */
function sorteio(semente: number): (ate: number) => number {
  const [MULTIPLICADOR, PASSO, MODULO] = [1_103_515_245n, 12_345n, 2_147_483_648n];
  let atual = BigInt(semente);
  return (ate) => {
    atual = (atual * MULTIPLICADOR + PASSO) % MODULO;
    return Number((atual * BigInt(ate + 1)) / MODULO);
  };
}

const DATAS = [VENCIMENTO, '2027-03-02', DIA_11, DIA_21, '2027-07-15'];
const PERCENTUAIS = ['0', '1', '2', '10.5'];

interface Sorteado {
  readonly limite: LimiteDeEncargos;
  readonly pagamento: Pagamento;
}

function sortear(ate: (maior: number) => number): Sorteado {
  const de = (opcoes: readonly string[]): string => opcoes[ate(opcoes.length - 1)] ?? '';
  const parcela = 3 + ate(200000);
  const valor = parcela + ate(1) * ate(400000);
  const [primeira, segunda] = [1 + ate(Math.floor(parcela / 3) - 1), 1 + ate(Math.floor(parcela / 3) - 1)];
  const anteriores = [baixa(primeira, ate(8000), de(DATAS)), baixa(segunda, ate(8000), de(DATAS))];
  const resto = parcela - primeira - segunda;
  const cena = {
    valor,
    parcela,
    multa: de(PERCENTUAIS),
    juros: de(PERCENTUAIS),
    ...(ate(1) === 1 && { teto: ate(20000) }),
    // Mínimos perto do valor: antes, na faixa e as duas condições juntas.
    regras: Array.from({ length: ate(2) }, () => Math.max(1, valor - 15000 + ate(45000))),
    outras: ate(1) * ate(15000),
    cobertos: ate(1) * ate(15000),
  };
  const limite = ate(2) === 0 ? aprovado(cena) : semAprovacao(cena);
  return {
    limite,
    pagamento: { principal: 1 + ate(resto - 1), em: de(DATAS), anteriores: anteriores.slice(ate(2)) },
  };
}

/** Os encargos em que `conferir` discorda de `maximoPara`. */
function divergencias({ limite, pagamento }: Sorteado, sorteados: readonly number[]): number[] {
  const { principal, em = DIA_11, anteriores = [] } = pagamento;
  const maximo = limite.maximoPara(anteriores, { principal: centavos(principal), data: data(em) });
  const naBorda = maximo === null ? [] : [Number(maximo.centavos), Number(maximo.centavos) + 1];
  return [...naBorda, ...sorteados]
    .filter((encargos) => encargos > 0)
    .filter((encargos) => {
      const cabe = maximo === null || centavos(encargos).menorOuIgual(maximo);
      return cabe !== (recusaCom(limite, pagamento, encargos) === null);
    });
}

describe('conferir aceita ⇔ encargo ≤ maximoPara (encargo > 0)', () => {
  it('em 5.000 cenas sorteadas, na borda e em volta dela', () => {
    const ate = sorteio(20270301);
    const vistos = { nulos: 0, zeros: 0, positivos: 0 };
    for (let caso = 0; caso < 5000; caso += 1) {
      const sorteado = sortear(ate);
      const sorteados = [1, 1 + ate(500), 1 + ate(10000), 1 + ate(60000)];
      expect(divergencias(sorteado, sorteados), `caso ${String(caso)}`).toEqual([]);
      const maximo = maximoDe(sorteado.limite, sorteado.pagamento);
      vistos.nulos += maximo === null ? 1 : 0;
      vistos.zeros += maximo === 0n ? 1 : 0;
      vistos.positivos += maximo !== null && maximo !== 0n ? 1 : 0;
    }
    // O sorteio passa pelos três tipos de resposta.
    expect(Math.min(...Object.values(vistos))).toBeGreaterThan(100);
  });
});
