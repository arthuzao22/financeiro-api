import { describe, expect, it } from 'vitest';
import { ErroRegra } from '../../../shared/errors/index.js';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { Dinheiro } from '../../valores/dinheiro.js';
import { Percentual } from '../../valores/percentual.js';
import { competenciaDosMeses } from '../competencia-da-recorrencia.js';
import { encargosAGravar, type EncargosPedidos, semEncargos } from '../encargos-da-recorrencia.js';
import { conferirRecorrenciaNova, type PedidoDeRecorrencia } from '../recorrencia-nova.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const pct = (texto: string): Percentual => Percentual.deTexto(texto);
const HOJE = data('2028-02-29');

/** Mensal de R$ 100,00 a partir de 10/03/2028, 100% numa categoria. */
const BASE: PedidoDeRecorrencia = {
  frequencia: 'mensal',
  intervalo: null,
  inicio: data('2028-03-10'),
  diaDeReferencia: null,
  fim: null,
  ocorrenciasMax: null,
  valor: Dinheiro.deTexto('100.00'),
  rateio: [{ categoriaId: 'aluguel', centroDeCustoId: null, percentual: pct('100') }],
  encargos: null,
  antecedenciaDias: 5,
};
const SEM_DESCONTO = { multa: pct('2'), jurosAoMes: pct('1') };

/** Os detalhes da recusa; nulo se passou. */
function recusa(troca: Partial<PedidoDeRecorrencia>): unknown {
  try {
    conferirRecorrenciaNova({ ...BASE, ...troca }, HOJE);
    return null;
  } catch (erro) {
    if (!(erro instanceof ErroRegra)) throw erro;
    return erro.detalhes;
  }
}
const daRecusaDosEncargos = (troca: Partial<EncargosPedidos>): unknown =>
  recusa({ encargos: { ...SEM_DESCONTO, ...troca } });

describe('início (D117 b)', () => {
  it.each([
    ['2028-02-28', { motivo: 'inicio_no_passado' }],
    ['2028-02-29', null],
    // Cinco anos depois de 29/02, o último dia de fevereiro.
    ['2033-02-28', null],
    ['2033-03-01', { motivo: 'inicio_distante' }],
  ])('hoje 29/02/2028, início em %s → %j', (inicio, esperado) => {
    expect(recusa({ inicio: data(inicio) })).toEqual(esperado);
  });
});

describe('datas, rateio e encargos', () => {
  it('a recusa das datas vem do domínio delas', () => {
    expect(recusa({ frequencia: 'personalizada' })).toEqual({ motivo: 'intervalo_obrigatorio' });
  });

  it('D117 d: cada linha do rateio precisa dar 1 centavo no valor', () => {
    const rateio = [
      { categoriaId: 'agua', centroDeCustoId: null, percentual: pct('0.004') },
      { categoriaId: 'aluguel', centroDeCustoId: null, percentual: pct('99.996') },
    ];
    expect(() => {
      conferirRecorrenciaNova({ ...BASE, rateio }, HOJE);
    }).toThrow(expect.objectContaining({ codigo: 'rateio_linha_sem_valor' }));
    expect(recusa({ rateio, valor: Dinheiro.deTexto('1000.00') })).toBeNull();
  });

  it.each([
    ['desconto de 99,99 até o vencimento', { desconto: Dinheiro.deTexto('99.99'), descontoDias: 0 }, null],
    ['desconto até o dia da geração (D117 h)', { desconto: Dinheiro.deTexto('5.00'), descontoDias: 5 }, null],
    [
      'desconto até a véspera da geração',
      { desconto: Dinheiro.deTexto('5.00'), descontoDias: 6 },
      { motivo: 'desconto_antes_da_geracao' },
    ],
    [
      'desconto igual ao valor',
      { desconto: Dinheiro.deTexto('100.00'), descontoDias: 5 },
      { motivo: 'desconto_maior_que_parcela' },
    ],
    ['desconto sem prazo', { desconto: Dinheiro.deTexto('5.00') }, { motivo: 'desconto_sem_data' }],
    ['prazo sem desconto', { descontoDias: 5 }, { motivo: 'data_sem_desconto' }],
    ['multa acima de 100%', { multa: pct('100.0001') }, { motivo: 'percentual_fora_da_faixa' }],
  ])('%s → %#', (_caso, troca, esperado) => {
    expect(daRecusaDosEncargos(troca)).toEqual(esperado);
  });
});

describe('como fica gravado', () => {
  it('sem encargos: tudo zero e prazo nulo', () => {
    const vazios = encargosAGravar(null);
    expect([vazios.desconto.centavos, vazios.descontoDias, semEncargos(vazios)]).toEqual([0n, null, true]);
    expect(semEncargos(encargosAGravar(SEM_DESCONTO))).toBe(false);
  });

  it('a competência volta dos meses do banco', () => {
    expect([0, -1].map(competenciaDosMeses)).toEqual(['mes_do_vencimento', 'mes_anterior']);
    expect(() => competenciaDosMeses(1)).toThrow('fora do previsto');
  });
});
