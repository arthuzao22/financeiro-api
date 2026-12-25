import { describe, expect, it } from 'vitest';
import { MARKETING, regra, titulo } from '../../aprovacoes/__tests__/apoio.js';
import { CRITERIO_DE_VALOR, CRITERIOS_SEM_VALOR } from '../../aprovacoes/criterios-da-regra.js';
import { FaixasDeAprovacao } from '../../aprovacoes/faixas-de-aprovacao.js';
import type { RegraDeAprovacao } from '../../aprovacoes/regra-de-aprovacao.js';
import { capturarRegra, centavos, data, pct } from '../../titulos/__tests__/apoio.js';
import { RegraDeEncargos } from '../../titulos/regra-de-encargos.js';
import type { TipoDoTitulo } from '../../titulos/titulo.maquina.js';
import type { BaixaDaParcela } from '../baixa-da-parcela.js';
import { Baixa } from '../baixa.js';
import { exigirDentroDoLimite } from '../limite-de-encargos.js';
import { LimiteSemAprovacao } from '../limite-sem-aprovacao.js';
import { ToleranciaDeBaixa } from '../tolerancia-de-baixa.js';

/** Casos do parecer da D75, em centavos. Vence em 01/03/2027 (segunda). */
const EM_DIA = '2027-03-01';
const EM_ATRASO = '2027-03-11';
const R1 = regra({ valorMinimo: centavos(500000) });
const R2 = regra({ valorMinimo: centavos(1000000) });
const COM_MAXIMO = regra({ valorMinimo: centavos(500000), valorMaximo: centavos(1000000) });
const DE_MARKETING = regra({ valorMinimo: centavos(500000), categoriaIds: [MARKETING] });
const faixas = new FaixasDeAprovacao(CRITERIOS_SEM_VALOR, CRITERIO_DE_VALOR);

interface Cena {
  /** V. */
  readonly valor: number;
  /** O. */
  readonly outras?: number;
  /** Encargos de outras parcelas dentro do teto aprovado delas. */
  readonly cobertos?: number;
  /** Padrão: o título inteiro. */
  readonly parcela?: number;
  readonly multaPct?: string;
  readonly jurosPct?: string;
  readonly regras?: readonly RegraDeAprovacao[];
  readonly tipo?: TipoDoTitulo;
}

const baixa = (principal: number, encargos: number, em = EM_DIA): BaixaDaParcela => ({
  principal: centavos(principal),
  multa: centavos(encargos),
  juros: centavos(0),
  data: data(em),
});

function limiteDe(cena: Cena): LimiteSemAprovacao {
  const {
    valor,
    outras = 0,
    cobertos = 0,
    parcela = valor,
    multaPct = '0',
    jurosPct = '0',
    regras = [R1],
  } = cena;
  const encargos = RegraDeEncargos.de({
    multa: pct(multaPct),
    jurosAoMes: pct(jurosPct),
    desconto: centavos(0),
    descontoAte: null,
  });
  return new LimiteSemAprovacao({
    valorDoTitulo: centavos(valor),
    encargosDasOutras: { contam: centavos(outras), cobertos: centavos(cobertos) },
    faixas: faixas.doTitulo(titulo(valor, { tipo: cena.tipo ?? 'pagar' }), regras),
    tolerancia: ToleranciaDeBaixa.da({ valor: centavos(parcela), vencimento: data(EM_DIA), encargos }),
  });
}

/** [limite, excesso] em centavos, ou `null` = passa. */
function conferir(
  cena: Cena,
  atual: BaixaDaParcela,
  anteriores: readonly BaixaDaParcela[] = [],
): readonly bigint[] | null {
  const acima = limiteDe(cena).conferir(anteriores, atual);
  return acima === null ? null : [acima.limite.centavos, acima.excesso.centavos];
}

const DOZE: Cena = { valor: 120000, parcela: 10000 };
const ANTIGO: Cena = { valor: 600000 };
const ANTIGO_COM_MULTA: Cena = { valor: 600000, multaPct: '2' };
const PERTO_DA_R2: Cena = { valor: 999000, regras: [R1, R2] };
const REDUZIDO: Cena = { valor: 400000 };

describe('LimiteSemAprovacao (D75)', () => {
  it.each<[string, Cena, BaixaDaParcela, readonly bigint[] | null]>([
    ['1', { valor: 10000 }, baixa(10000, 5000000), [489999n, 4510001n]],
    ['2: no limite', { valor: 10000 }, baixa(10000, 489999), null],
    ['2: um centavo acima', { valor: 10000 }, baixa(10000, 490000), [489999n, 1n]],
    ['2: dois centavos acima', { valor: 10000 }, baixa(10000, 490001), [489999n, 2n]],
    ['3: no limite', { ...DOZE, outras: 200000 }, baixa(10000, 179999), null],
    ['3: um centavo acima', { ...DOZE, outras: 200000 }, baixa(10000, 180000), [179999n, 1n]],
    ['3: dois centavos acima', { ...DOZE, outras: 200000 }, baixa(10000, 180001), [179999n, 2n]],
    ['5: baixa da outra estornada, no limite', DOZE, baixa(10000, 379999), null],
    ['5: um centavo acima', DOZE, baixa(10000, 380000), [379999n, 1n]],
    [
      '6: a multa prevista conta',
      { valor: 499000, multaPct: '2' },
      baixa(499000, 9980, EM_ATRASO),
      [999n, 8981n],
    ],
    ['8: sem encargo', ANTIGO, baixa(600000, 0), null],
    ['8: 4999', ANTIGO, baixa(600000, 4999), null],
    ['8: 5000', ANTIGO, baixa(600000, 5000), null],
    ['8: 5001', ANTIGO, baixa(600000, 5001), [5000n, 1n]],
    ['8: 5000000', ANTIGO, baixa(600000, 5000000), [5000n, 4995000n]],
    ['9: 16999', ANTIGO_COM_MULTA, baixa(600000, 16999, EM_ATRASO), null],
    ['9: 17000', ANTIGO_COM_MULTA, baixa(600000, 17000, EM_ATRASO), null],
    ['9: 17001', ANTIGO_COM_MULTA, baixa(600000, 17001, EM_ATRASO), [17000n, 1n]],
    ['10: antes da R2', PERTO_DA_R2, baixa(999000, 999), null],
    ['10: alcança a R2, abaixo da tolerância', PERTO_DA_R2, baixa(999000, 1000), [999n, 1n]],
    ['13: aprovado e reduzido, no limite', REDUZIDO, baixa(400000, 99999), null],
    ['13: um centavo acima', REDUZIDO, baixa(400000, 100000), [99999n, 1n]],
    ['13: dois centavos acima', REDUZIDO, baixa(400000, 100001), [99999n, 2n]],
    ['14: a receber', { valor: 10000, tipo: 'receber' }, baixa(10000, 5000000), null],
    ['14: R1 só de Marketing', { valor: 10000, regras: [DE_MARKETING] }, baixa(10000, 5000000), null],
    [
      '15: a regra com máximo não é contornada',
      { valor: 10000, regras: [COM_MAXIMO] },
      baixa(10000, 5000000),
      [489999n, 4510001n],
    ],
  ])('caso %s', (...caso) => {
    const [, cena, atual, esperado] = caso;
    expect(conferir(cena, atual)).toEqual(esperado);
  });

  it('caso 4: soma as baixas anteriores da parcela', () => {
    const anteriores = [baixa(5000, 200000)];
    expect(conferir(DOZE, baixa(5000, 179999), anteriores)).toBeNull();
    const acima = limiteDe(DOZE).conferir(anteriores, baixa(5000, 180000));
    expect(acima).toEqual({
      codigo: 'encargos_exigem_aprovacao',
      limite: centavos(379999),
      informado: centavos(380000),
      excesso: centavos(1),
      totalComEncargos: centavos(500000),
    });
  });

  it('caso 7: o desconto não compensa a multa', () => {
    const parcela = { valor: centavos(499000), valorBaixado: centavos(0), status: 'aberta' } as const;
    const encargos = { multa: centavos(1000), juros: centavos(0), desconto: centavos(1000) };
    const pagamento = { valorPago: centavos(499000), encargos, data: data(EM_DIA) };
    const { alocacao } = Baixa.registrar(parcela, pagamento, data(EM_DIA));
    expect(conferir({ valor: 499000 }, { ...alocacao, data: data(EM_DIA) })).toEqual([999n, 1n]);
  });

  it('as outras parcelas já passaram da faixa: limite zero', () => {
    expect(conferir({ ...DOZE, outras: 5000000 }, baixa(10000, 1))).toEqual([0n, 1n]);
  });

  it('D77 h: os cobertos por teto não ocupam a faixa, mas entram no total', () => {
    const cena = { ...DOZE, cobertos: 5000000 };
    expect(conferir(cena, baixa(10000, 379999))).toBeNull();
    expect(limiteDe(cena).conferir([], baixa(10000, 380000))).toMatchObject({
      limite: centavos(379999),
      excesso: centavos(1),
      totalComEncargos: centavos(5500000),
    });
  });

  it('com as duas condições violadas vale o menor limite', () => {
    expect(conferir(PERTO_DA_R2, baixa(999000, 5001))).toEqual([999n, 4002n]);
    expect(conferir({ valor: 500000, regras: [R1, R2] }, baixa(500000, 500000))).toEqual([5000n, 495000n]);
  });

  describe('depois de um estorno, a baixa dentro do previsto dela', () => {
    const anteriores = [baixa(10000, 2233, EM_ATRASO)];
    const atual = baixa(10000, 233, EM_ATRASO);
    const cena: Cena = { valor: 600000, parcela: 100000, multaPct: '2', jurosPct: '1' };

    it('passa na faixa, mesmo com a soma acima do limite da D69', () => {
      expect(conferir(cena, atual, anteriores)).toBeNull();
      expect(conferir(cena, baixa(10000, 234, EM_ATRASO), anteriores)).toEqual([866n, 1601n]);
    });

    it('alcança a faixa seguinte: o limite é o dela, não o da condição que passou', () => {
      const regras = [R1, regra({ valorMinimo: centavos(602000) })];
      expect(conferir({ ...cena, regras }, atual, anteriores)).toEqual([1999n, 467n]);
    });
  });

  it('regra sem mínimo: vale a tolerância; regra inativa: sem limite', () => {
    expect(conferir({ valor: 10000, regras: [regra()] }, baixa(10000, 200))).toBeNull();
    expect(conferir({ valor: 10000, regras: [regra()] }, baixa(10000, 201))).toEqual([200n, 1n]);
    const inativas = [regra({ ativo: false }), regra({ ...R1, ativo: false })];
    expect(conferir({ valor: 10000, regras: inativas }, baixa(10000, 5000000))).toBeNull();
  });

  it('acima do limite: 422 com os quatro valores em decimal; no limite, passa', () => {
    const limite = limiteDe({ valor: 10000 });
    const erro = capturarRegra(() => {
      const atual = { ...baixa(10000, 4000000), juros: centavos(1000000) };
      exigirDentroDoLimite(limite.conferir([], atual));
    });
    expect(erro).toMatchObject({
      codigo: 'encargos_exigem_aprovacao',
      detalhes: {
        limite: '4899.99',
        informado: '50000.00',
        excesso: '45100.01',
        totalComEncargos: '50100.00',
      },
    });
    expect(limite.conferir([], baixa(10000, 489999))).toBeNull();
  });
});
