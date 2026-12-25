// S6.5b · os encargos sugeridos: baixar com os valores da prévia grava informados = sugeridos.
import { describe, expect, it } from 'vitest';
import { capturarRegra, centavos, data, pct } from '../../titulos/__tests__/apoio.js';
import { RegraDeEncargos } from '../../titulos/regra-de-encargos.js';
import { Baixa } from '../baixa.js';
import { baixaSugerida, encargosSugeridos, type ParcelaComEncargos } from '../baixa-sugerida.js';

const HOJE = data('2027-06-30');

interface Campos {
  readonly valor?: number;
  readonly baixado?: number;
  readonly vencimento?: string;
  readonly multa?: string;
  readonly juros?: string;
  readonly desconto?: number;
  readonly ate?: string;
}

const PADRAO = {
  valor: 100_000,
  baixado: 0,
  vencimento: '2027-03-10',
  multa: '2',
  juros: '1',
  desconto: 0,
  ate: undefined,
};

/** Padrão: R$ 1.000,00 para quarta, 10/03/2027, multa de 2% e juros de 1% ao mês. */
function parcelaDe(campos: Campos = {}): ParcelaComEncargos {
  const { valor, baixado, vencimento, multa, juros, desconto, ate } = { ...PADRAO, ...campos };
  return {
    valor: centavos(valor),
    valorBaixado: centavos(baixado),
    vencimento: data(vencimento),
    encargos: RegraDeEncargos.de({
      multa: pct(multa),
      jurosAoMes: pct(juros),
      desconto: centavos(desconto),
      descontoAte: ate === undefined ? null : data(ate),
    }),
  };
}

function sugerir(parcela: ParcelaComEncargos, principal: number, em: string): readonly bigint[] {
  const baixa = baixaSugerida(parcela, { principal: centavos(principal), data: data(em) }, HOJE);
  const { multa, juros, desconto } = baixa.alocacao;
  return [multa, juros, desconto, baixa.valorPago].map((valor) => valor.centavos);
}

const COM_DESCONTO = { desconto: 5000, ate: '2027-03-05' };

describe('baixaSugerida', () => {
  const sabado = { vencimento: '2027-05-15' };
  it.each<{
    readonly caso: string;
    readonly parcela?: Campos;
    readonly principal?: number;
    readonly em: string;
    /** Multa, juros, desconto e valor pago. */
    readonly esperado: readonly bigint[];
  }>([
    { caso: 'dez dias de atraso', em: '2027-03-20', esperado: [2000n, 333n, 0n, 102_333n] },
    { caso: 'no vencimento', em: '2027-03-10', esperado: [0n, 0n, 0n, 100_000n] },
    { caso: 'parcial', principal: 40_000, em: '2027-03-20', esperado: [800n, 133n, 0n, 40_933n] },
    {
      caso: 'o resto, depois da parcial',
      parcela: { baixado: 40_000 },
      principal: 60_000,
      em: '2027-03-30',
      esperado: [1200n, 400n, 0n, 61_600n],
    },
    {
      caso: 'desconto no último dia',
      parcela: COM_DESCONTO,
      em: '2027-03-05',
      esperado: [0n, 0n, 5000n, 95_000n],
    },
    {
      caso: 'desconto um dia depois',
      parcela: COM_DESCONTO,
      em: '2027-03-06',
      esperado: [0n, 0n, 0n, 100_000n],
    },
    {
      caso: 'parcial não tem desconto',
      parcela: COM_DESCONTO,
      principal: 99_999,
      em: '2027-03-05',
      esperado: [0n, 0n, 0n, 99_999n],
    },
    { caso: 'sábado, na segunda', parcela: sabado, em: '2027-05-17', esperado: [0n, 0n, 0n, 100_000n] },
    { caso: 'sábado, na terça', parcela: sabado, em: '2027-05-18', esperado: [2000n, 100n, 0n, 102_100n] },
    { caso: 'um centavo', principal: 1, em: '2027-03-20', esperado: [0n, 0n, 0n, 1n] },
  ])('$caso', ({ parcela, principal = 100_000, em, esperado }) => {
    expect(sugerir(parcelaDe(parcela), principal, em)).toEqual(esperado);
  });

  it('data futura vem antes do saldo; acima do saldo é regra (422), não erro do cálculo', () => {
    const parcela = parcelaDe({ baixado: 40_000 });
    const futura = capturarRegra(() => sugerir(parcela, 60_001, '2027-07-01'));
    expect([futura.codigo, futura.detalhes]).toEqual(['data_efetiva_futura', { hoje: '2027-06-30' }]);
    const acima = capturarRegra(() => sugerir(parcela, 60_001, '2027-03-20'));
    expect([acima.codigo, acima.detalhes]).toEqual(['baixa_acima_do_saldo', { saldo: '600.00' }]);
  });
});

const REGRAS: readonly Campos[] = [
  { multa: '0', juros: '0' },
  { multa: '2', juros: '1' },
  { multa: '0.3333', juros: '0.0333' },
  { multa: '100', juros: '100' },
  { multa: '2.5', juros: '3.75', desconto: 1, ate: '2027-05-15' },
  { multa: '10', juros: '0.5', desconto: 6, ate: '2027-05-10' },
];
/** Antes e no limite dos descontos, no sábado do vencimento, na segunda, e com 3, 16 e 46 dias. */
const DATAS = [
  '2027-05-10',
  '2027-05-11',
  '2027-05-15',
  '2027-05-17',
  '2027-05-18',
  '2027-05-31',
  '2027-06-30',
];
/** Valor da parcela e quanto dela já foi baixado. */
const SALDOS: readonly (readonly [number, number])[] = [
  [7, 0],
  [101, 100],
  [33_333, 0],
  [100_000, 40_001],
  [999_999_999_999_999, 0],
  [999_999_999_999_999, 123_456_789],
];

interface Caso {
  readonly parcela: ParcelaComEncargos;
  readonly principal: number;
}

/** Um centavo, a metade, um centavo a menos e o saldo todo de cada parcela. */
function casosDa(regra: Campos): readonly Caso[] {
  return SALDOS.flatMap(([valor, baixado]) => {
    const parcela = parcelaDe({ ...regra, valor, baixado, vencimento: '2027-05-15' });
    const saldo = valor - baixado;
    const principais = [1, Math.ceil(saldo / 2), saldo - 1, saldo].filter((principal) => principal > 0);
    return principais.map((principal) => ({ parcela, principal }));
  });
}

/** O que a baixa grava ao receber os valores da prévia: os informados e os sugeridos da auditoria. */
function idaEVolta({ parcela, principal }: Caso, em: string): void {
  const pedido = { principal: centavos(principal), data: data(em) };
  const previa = baixaSugerida(parcela, pedido, HOJE);
  const { multa, juros, desconto } = previa.alocacao;
  const informado = { valorPago: previa.valorPago, encargos: { multa, juros, desconto }, data: previa.data };
  const gravada = Baixa.registrar(parcela, informado, HOJE);
  expect(gravada.alocacao).toEqual({ principal: pedido.principal, ...informado.encargos });
  const { principal: abatido } = gravada.alocacao;
  expect(encargosSugeridos(parcela, { principal: abatido, data: gravada.data })).toEqual(informado.encargos);
}

describe('ida e volta: informados = sugeridos, no centavo', () => {
  it.each(REGRAS)('multa $multa%, juros $juros%, desconto $desconto', (regra) => {
    for (const caso of casosDa(regra)) {
      for (const em of DATAS) idaEVolta(caso, em);
    }
  });
});
