// S5.4b · camposSensiveisAlterados (RN-10, D60 a) sobre planos reais; cenários E13 a E25 do parecer.
import { describe, expect, it } from 'vitest';
import { Competencia } from '../../valores/competencia.js';
import { camposSensiveisAlterados } from '../campos-sensiveis.js';
import {
  planejarEdicao,
  type LinhaEmEdicao,
  type ParcelaEmEdicao,
  type PedidoDeEdicao,
  type TituloEmEdicao,
} from '../edicao-do-titulo.js';
import { centavos, data, pct } from './apoio.js';

const linha = (categoriaId: string, valor: number, percentual: string | null): LinhaEmEdicao => ({
  categoriaId,
  centroDeCustoId: null,
  valor: centavos(valor),
  percentual: percentual === null ? null : pct(percentual),
});

function parcela(id: string, numero: number, campos: Partial<ParcelaEmEdicao> = {}): ParcelaEmEdicao {
  return {
    id,
    numero,
    valor: centavos(900000),
    vencimento: data('2027-04-10'),
    contaPrevistaId: null,
    status: 'aberta',
    multa: pct('0'),
    jurosAoMes: pct('0'),
    desconto: centavos(0),
    descontoAte: null,
    versao: 1,
    ...campos,
  };
}

/** Base do parecer: 900000 em 10/04/2027, 100% Aluguel. */
function base(campos: Partial<TituloEmEdicao> = {}): TituloEmEdicao {
  return {
    pessoa: { id: 'fornecedor' },
    descricao: 'Aluguel',
    documentoNumero: null,
    linhaDigitavel: null,
    competencia: Competencia.deTexto('2027-03'),
    valorTotal: centavos(900000),
    parcelas: [parcela('p1', 1)],
    rateio: [linha('aluguel', 900000, '100')],
    ...campos,
  };
}

const manual = (
  ...parcelas: readonly (readonly [string | undefined, number, string])[]
): PedidoDeEdicao['parcelamento'] => ({
  modo: 'manual',
  parcelas: parcelas.map(([id, valor, vencimento]) => ({
    id,
    valor: centavos(valor),
    vencimento: data(vencimento),
  })),
});

const encargos = (campos: object): PedidoDeEdicao['encargos'] => ({
  multa: pct('0'),
  jurosAoMes: pct('0'),
  desconto: centavos(0),
  ...campos,
});

function campos(pedido: PedidoDeEdicao, atual: TituloEmEdicao = base()): readonly string[] {
  const plano = planejarEdicao(atual, pedido);
  if (plano === null) throw new Error('esperava um plano');
  return camposSensiveisAlterados(atual, plano);
}

const DUAS = base({
  parcelas: [parcela('p1', 1, { valor: centavos(400000) }), parcela('p2', 2, { valor: centavos(500000) })],
});

describe('camposSensiveisAlterados (RN-10)', () => {
  it.each<[string, PedidoDeEdicao]>([
    ['descrição', { descricao: 'Outra' }],
    ['documento', { documentoNumero: 'NF 1' }],
    ['competência', { competencia: Competencia.deTexto('2027-04') }],
    ['conta prevista', { contaPrevistaId: 'conta' }],
  ])('E22: só %s não é sensível', (_nome, pedido) => {
    expect(campos(pedido)).toEqual([]);
  });

  it('E23: renumeração pura não é sensível', () => {
    const pedido = { parcelamento: manual(['p2', 500000, '2027-04-10'], ['p1', 400000, '2027-04-10']) };
    expect(campos(pedido, DUAS)).toEqual([]);
  });

  it.each<[string, PedidoDeEdicao, readonly string[]]>([
    ['E08 total novo', { parcelamento: manual(['p1', 850000, '2027-04-10']) }, ['valor', 'rateio']],
    [
      'E13 1 → 3 parcelas, mesmo total',
      {
        parcelamento: manual(
          ['p1', 300000, '2027-04-10'],
          [undefined, 300000, '2027-05-10'],
          [undefined, 300000, '2027-06-10'],
        ),
      },
      ['valor', 'vencimento'],
    ],
    ['E15 multa', { encargos: encargos({ multa: pct('2') }) }, ['encargos']],
    [
      'E16 desconto',
      { encargos: encargos({ desconto: centavos(10000), descontoAte: data('2027-04-10') }) },
      ['encargos'],
    ],
    ['E21 vencimento', { parcelamento: manual(['p1', 900000, '2027-04-20']) }, ['vencimento']],
    ['E21 fornecedor', { pessoaId: 'outro' }, ['pessoa']],
    [
      'E21 centro de custo',
      {
        rateio: {
          modo: 'percentual',
          linhas: [{ categoriaId: 'aluguel', centroDeCustoId: 'loja', percentual: pct('100') }],
        },
      },
      ['rateio'],
    ],
    ['E21 incluir linha', { linhaDigitavel: '1'.repeat(47) }, ['linhaDigitavel']],
    [
      'E24 parcela idêntica sem id',
      { parcelamento: manual([undefined, 900000, '2027-04-10']) },
      ['valor', 'vencimento'],
    ],
  ])('%s', (_nome, pedido, esperados) => {
    expect(campos(pedido)).toEqual(esperados);
  });

  it('E14: redistribuir o mesmo total muda o valor', () => {
    const pedido = { parcelamento: manual(['p1', 450000, '2027-04-10'], ['p2', 450000, '2027-04-10']) };
    expect(campos(pedido, DUAS)).toEqual(['valor']);
  });

  it('E20: retirar uma parcela muda valor, vencimento e rateio', () => {
    const pedido = { parcelamento: manual(['p1', 400000, '2027-04-10']) };
    expect(campos(pedido, DUAS)).toEqual(['valor', 'vencimento', 'rateio']);
  });

  it('E18: rateio só reordenado conta', () => {
    const atual = base({ rateio: [linha('aluguel', 600000, null), linha('ads', 300000, null)] });
    const linhas = [...atual.rateio].reverse();
    expect(campos({ rateio: { modo: 'valor', linhas } }, atual)).toEqual(['rateio']);
  });

  it('E21: remover a linha digitável conta; a mesma com separadores, não', () => {
    const atual = base({ linhaDigitavel: '1'.repeat(47) });
    expect(campos({ linhaDigitavel: null }, atual)).toEqual(['linhaDigitavel']);
    const comEspacos = `${'1'.repeat(10)} ${'1'.repeat(37)}`;
    expect(campos({ descricao: 'Outra', linhaDigitavel: comEspacos }, atual)).toEqual([]);
  });
});
