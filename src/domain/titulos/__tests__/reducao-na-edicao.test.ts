// S6.F7 (D96) · valor reduzido ao editar título a receber; valores em centavos.
import { describe, expect, it } from 'vitest';
import { Competencia } from '../../valores/competencia.js';
import {
  planejarEdicao,
  type ParcelaEmEdicao,
  type PedidoDeEdicao,
  type TituloEmEdicao,
} from '../edicao-do-titulo.js';
import type { StatusDaParcela } from '../parcela.maquina.js';
import { type TituloComValor, valorReduzido } from '../reducao-na-edicao.js';
import { centavos, data, pct } from './apoio.js';

const VENCIMENTO = data('2026-12-20');

const parcela = (id: string, numero: number, status: StatusDaParcela = 'aberta'): ParcelaEmEdicao => ({
  id,
  numero,
  valor: centavos(50_000),
  vencimento: VENCIMENTO,
  contaPrevistaId: null,
  status,
  multa: pct('0'),
  jurosAoMes: pct('0'),
  desconto: centavos(0),
  descontoAte: null,
  versao: 1,
});

/** R$ 1.000,00 a receber em p1 e p2 de 500,00; p0, de 500,00, já cancelada, fora do total. */
const TITULO: TituloEmEdicao & TituloComValor = {
  tipo: 'receber',
  pessoa: { id: 'cliente' },
  descricao: 'Mensalidade',
  documentoNumero: null,
  linhaDigitavel: null,
  competencia: Competencia.deTexto('2026-12'),
  valorTotal: centavos(100_000),
  parcelas: [parcela('p0', 3, 'cancelada'), parcela('p1', 1), parcela('p2', 2)],
  rateio: [
    { categoriaId: 'receita', centroDeCustoId: null, valor: centavos(100_000), percentual: pct('100') },
  ],
};

const manual = (...parcelas: readonly (readonly [string | undefined, number])[]): PedidoDeEdicao => ({
  parcelamento: {
    modo: 'manual',
    parcelas: parcelas.map(([id, valor]) => ({ id, valor: centavos(valor), vencimento: VENCIMENTO })),
  },
});

const iguais = (valorTotal: number, quantidade: number): PedidoDeEdicao => ({
  parcelamento: {
    modo: 'partes_iguais',
    valorTotal: centavos(valorTotal),
    quantidade,
    primeiroVencimento: VENCIMENTO,
    intervalo: { unidade: 'meses', quantidade: 1 },
  },
});

describe('valorReduzido (D96)', () => {
  it.each<[string, PedidoDeEdicao, boolean]>([
    ['um centavo a menos', manual(['p1', 49_999], ['p2', 50_000]), true],
    ['de 1.000,00 para 0,01', manual(['p1', 1]), true],
    ['parcela tirada', manual(['p1', 50_000]), true],
    ['parcela tirada, com parte do valor nas que ficam', manual(['p1', 99_999]), true],
    ['parcela trocada por outra menor', manual(['p1', 50_000], [undefined, 49_999]), true],
    ['partes iguais de um total menor', iguais(99_999, 3), true],
    ['mesmo total', { descricao: 'Outra' }, false],
    ['redivisão com o mesmo total', manual(['p1', 1], ['p2', 99_999]), false],
    ['redivisão em mais parcelas', iguais(100_000, 3), false],
    ['parcela tirada com o total inteiro na outra', manual(['p1', 100_000]), false],
    ['um centavo a mais', manual(['p1', 50_001], ['p2', 50_000]), false],
  ])('%s', (_caso, pedido, esperado) => {
    const plano = planejarEdicao(TITULO, pedido);
    if (plano === null) throw new Error('esperava um plano');
    expect(valorReduzido(TITULO, plano)).toBe(esperado);
    expect(valorReduzido({ ...TITULO, tipo: 'pagar' }, plano)).toBe(false);
  });
});
