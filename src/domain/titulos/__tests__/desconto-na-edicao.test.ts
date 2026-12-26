// S6.F6 (D94) · desconto criado ou aumentado ao editar título a receber; valores em centavos.
import { describe, expect, it } from 'vitest';
import { Competencia } from '../../valores/competencia.js';
import { descontoCriadoOuAumentado, type TituloComDesconto } from '../desconto-na-edicao.js';
import {
  planejarEdicao,
  type ParcelaEmEdicao,
  type PedidoDeEdicao,
  type TituloEmEdicao,
} from '../edicao-do-titulo.js';
import { centavos, data, pct } from './apoio.js';

const VENCIMENTO = '2026-12-20';
const PRAZO = '2026-12-10';

const parcela = (id: string, numero: number, desconto: number): ParcelaEmEdicao => ({
  id,
  numero,
  valor: centavos(100_000),
  vencimento: data(VENCIMENTO),
  contaPrevistaId: null,
  status: 'aberta',
  multa: pct('2'),
  jurosAoMes: pct('1'),
  desconto: centavos(desconto),
  descontoAte: desconto === 0 ? null : data(PRAZO),
  versao: 1,
});

type Titulo = TituloEmEdicao & TituloComDesconto;

/** Uma ou mais parcelas de 100000, com o mesmo desconto até 10/12. */
const tituloCom = (desconto: number, ids: readonly string[] = ['p1']): Titulo => ({
  tipo: 'receber',
  pessoa: { id: 'cliente' },
  descricao: 'Mensalidade',
  documentoNumero: null,
  linhaDigitavel: null,
  competencia: Competencia.deTexto('2026-12'),
  valorTotal: centavos(100_000 * ids.length),
  parcelas: ids.map((id, i) => parcela(id, i + 1, desconto)),
  rateio: [
    {
      categoriaId: 'receita',
      centroDeCustoId: null,
      valor: centavos(100_000 * ids.length),
      percentual: pct('100'),
    },
  ],
});

const encargos = (desconto: number, ate: string = PRAZO, multa = '2'): PedidoDeEdicao => ({
  encargos: {
    multa: pct(multa),
    jurosAoMes: pct('1'),
    desconto: centavos(desconto),
    ...(desconto > 0 && { descontoAte: data(ate) }),
  },
});

const manual = (...parcelas: readonly (readonly [string | undefined, number])[]): PedidoDeEdicao => ({
  parcelamento: {
    modo: 'manual',
    parcelas: parcelas.map(([id, valor]) => ({ id, valor: centavos(valor), vencimento: data(VENCIMENTO) })),
  },
});

function exige(titulo: Titulo, pedido: PedidoDeEdicao): readonly boolean[] {
  const plano = planejarEdicao(titulo, pedido);
  if (plano === null) throw new Error('esperava um plano');
  return [
    descontoCriadoOuAumentado(titulo, plano),
    descontoCriadoOuAumentado({ ...titulo, tipo: 'pagar' }, plano),
  ];
}

describe('descontoCriadoOuAumentado (D94)', () => {
  it.each<[string, number, PedidoDeEdicao, boolean]>([
    ['99999 onde não havia', 0, encargos(99_999), true],
    ['um centavo onde não havia', 0, encargos(1), true],
    ['um centavo a mais', 5_000, encargos(5_001), true],
    ['um dia a mais de prazo', 5_000, encargos(5_000, '2026-12-11'), true],
    ['menor com prazo mais longo', 5_000, encargos(4_999, '2026-12-11'), true],
    ['maior com prazo mais curto', 5_000, encargos(5_001, '2026-12-09'), true],
    ['um centavo a menos', 5_000, encargos(4_999), false],
    ['prazo mais curto', 5_000, encargos(5_000, '2026-12-09'), false],
    ['zerado', 5_000, encargos(0), false],
    ['encargos tirados', 5_000, { encargos: null }, false],
    ['só a multa', 5_000, encargos(5_000, PRAZO, '3'), false],
    ['só a descrição', 5_000, { descricao: 'Outra' }, false],
    ['valor da parcela', 5_000, manual(['p1', 90_000]), false],
  ])('%s', (...caso) => {
    const [, desconto, pedido, esperado] = caso;
    expect(exige(tituloCom(desconto), pedido)).toEqual([esperado, false]);
  });

  it('parcela nova conta quando nasce com desconto: o do título ou um novo', () => {
    const divide = manual(['p1', 50_000], [undefined, 50_000]);
    expect(exige(tituloCom(5_000), divide)).toEqual([true, false]);
    expect(exige(tituloCom(0), divide)).toEqual([false, false]);
    expect(exige(tituloCom(0), { ...divide, ...encargos(1) })).toEqual([true, false]);
    expect(exige(tituloCom(5_000), { ...divide, encargos: null })).toEqual([false, false]);
  });

  it('tirar uma parcela não cria desconto na que fica', () => {
    const duas = tituloCom(5_000, ['p1', 'p2']);
    expect(exige(duas, manual(['p1', 100_000]))).toEqual([false, false]);
    expect(exige(duas, encargos(5_001))).toEqual([true, false]);
  });
});
