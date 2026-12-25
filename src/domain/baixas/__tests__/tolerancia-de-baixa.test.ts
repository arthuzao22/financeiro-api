import { describe, expect, it } from 'vitest';
import { capturarRegra, centavos, data, pct } from '../../titulos/__tests__/apoio.js';
import { RegraDeEncargos } from '../../titulos/regra-de-encargos.js';
import type { BaixaDaParcela } from '../baixa-da-parcela.js';
import { exigirDentroDoLimite } from '../limite-de-encargos.js';
import { LimiteDoAprovado } from '../limite-do-aprovado.js';
import { ToleranciaDeBaixa, type ConferenciaDaTolerancia } from '../tolerancia-de-baixa.js';

const COM_REGRA = RegraDeEncargos.de({
  multa: pct('2'),
  jurosAoMes: pct('1'),
  desconto: centavos(0),
  descontoAte: null,
});
const SEM_REGRA = RegraDeEncargos.vazia();
const DIA_11 = '2027-03-11';
const DIA_21 = '2027-03-21';

const baixa = (principal: number, encargos: number, em = DIA_11): BaixaDaParcela => ({
  principal: centavos(principal),
  multa: centavos(encargos),
  juros: centavos(0),
  data: data(em),
});
const tolerancia = (regra = COM_REGRA, valor = 100000, vencimento = '2027-03-01'): ToleranciaDeBaixa =>
  new ToleranciaDeBaixa(regra, { valor: centavos(valor), vencimento: data(vencimento) });
const emCentavos = (c: ConferenciaDaTolerancia): bigint[] =>
  [c.previsto, c.tolerancia, c.limite, c.informado, c.excesso].map((valor) => valor.centavos);

describe('ToleranciaDeBaixa (D69)', () => {
  it.each<[string, readonly [...BaixaDaParcela[], BaixaDaParcela], readonly bigint[]]>([
    ['T01 no limite', [baixa(100000, 4333)], [2333n, 2000n, 4333n, 4333n, 0n]],
    ['T02 um centavo acima', [baixa(100000, 4334)], [2333n, 2000n, 4333n, 4334n, 1n]],
    ['T03 parcial no limite', [baixa(40000, 1733)], [933n, 800n, 1733n, 1733n, 0n]],
    ['T03 parcial acima', [baixa(40000, 1734)], [933n, 800n, 1733n, 1734n, 1n]],
    [
      'T04 soma no limite',
      [baixa(40000, 1733), baixa(60000, 2800, DIA_21)],
      [2533n, 2000n, 4533n, 4533n, 0n],
    ],
    ['T05 soma acima', [baixa(40000, 1733), baixa(60000, 2801, DIA_21)], [2533n, 2000n, 4533n, 4534n, 1n]],
    ['T06 depois do estorno', [baixa(100000, 4667, DIA_21)], [2667n, 2000n, 4667n, 4667n, 0n]],
    ['T06 acima', [baixa(100000, 4668, DIA_21)], [2667n, 2000n, 4667n, 4668n, 1n]],
  ])('%s', (_caso, baixas, esperado) => {
    const conferencia = tolerancia().conferir(baixas.slice(0, -1), baixas[baixas.length - 1] ?? baixa(0, 0));
    expect(emCentavos(conferencia)).toEqual(esperado);
  });

  it.each([
    ['T07 e T08: teto de R$ 50,00 na soma', 1000, 0n],
    ['T08 um centavo acima do teto', 1001, 1n],
  ])('%s', (_caso, encargos, excesso) => {
    const conferencia = tolerancia(SEM_REGRA, 400000).conferir(
      [baixa(200000, 4000)],
      baixa(200000, encargos),
    );
    expect(conferencia.excesso.centavos).toBe(excesso);
  });

  it.each([
    [249999, 5000n],
    [250000, 5000n],
    [250001, 5000n],
    [24, 0n],
    [25, 0n],
    [26, 1n],
    [75, 2n],
    [125, 2n],
    [1, 0n],
  ])('T09, T10 e T12: principal %i → tolerância %s (meio-para-par)', (principal, esperada) => {
    const conferencia = tolerancia(SEM_REGRA, 300000).conferir([], baixa(principal, 0));
    expect(conferencia.tolerancia.centavos).toBe(esperada);
  });

  describe('depois de estornar a baixa grande, sobrou encargo acima do limite', () => {
    const sobrou = [baixa(10000, 2000)];
    it.each([
      ['T14 sem encargo passa', baixa(10000, 0), 0n],
      ['T15 um centavo de encargo', baixa(10000, 1), 1601n],
      ['T16 a baixa grande de novo', baixa(90000, 1), 1n],
    ])('%s', (_caso, atual, excesso) => {
      expect(tolerancia(SEM_REGRA).conferir(sobrou, atual).excesso.centavos).toBe(excesso);
    });
  });

  it.each([
    ['o encargo previsto dela passa', 233, 0n],
    ['um centavo acima do previsto conta a soma toda', 234, 1601n],
  ])('sobra de estorno, com regra: %s', (_caso, encargos, excesso) => {
    const conferencia = tolerancia().conferir([baixa(10000, 2233)], baixa(10000, encargos));
    expect(conferencia.excesso.centavos).toBe(excesso);
  });

  it.each([
    ['F01 vence no sábado, paga na segunda', '2027-01-11', [0n, 2000n]],
    ['F02 paga na terça: 3 dias', '2027-01-12', [2100n, 4100n]],
  ])('%s', (_caso, em, esperado) => {
    const conferencia = tolerancia(COM_REGRA, 100000, '2027-01-09').conferir([], baixa(100000, 0, em));
    expect([conferencia.previsto.centavos, conferencia.limite.centavos]).toEqual(esperado);
  });

  it('multa e juros somam', () => {
    const atual = { ...baixa(100000, 2000), juros: centavos(2334) };
    expect(tolerancia().conferir([], atual).excesso.centavos).toBe(1n);
  });

  it('LimiteDoAprovado: recusa com o excesso, sem o total do título, e deixa passar no limite', () => {
    const limite = new LimiteDoAprovado(tolerancia());
    const erro = capturarRegra(() => {
      exigirDentroDoLimite(limite.conferir([], baixa(100000, 4334)));
    });
    expect(erro.codigo).toBe('baixa_acima_do_aprovado');
    expect(erro.detalhes).toEqual({ limite: '43.33', informado: '43.34', excesso: '0.01' });
    expect(limite.conferir([], baixa(100000, 4333))).toBeNull();
  });
});
