import { describe, expect, it } from 'vitest';
import { ErroRegra } from '../../../shared/errors/index.js';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { Dinheiro } from '../../valores/dinheiro.js';
import { Percentual } from '../../valores/percentual.js';
import type { PedidoDeEdicaoDaRecorrencia, RecorrenciaEmEdicao } from '../campos-da-edicao.js';
import {
  type PlanoDaEdicaoDaRecorrencia,
  planejarEdicaoDaRecorrencia,
  proximaDataMarcada,
} from '../edicao-da-recorrencia.js';
import { encargosAGravar } from '../encargos-da-recorrencia.js';
import type { ValorComVigencia } from '../valor-vigente.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const pct = (texto: string): Percentual => Percentual.deTexto(texto);
const valor = (texto: string, desde: string): ValorComVigencia => ({
  valor: Dinheiro.deTexto(texto),
  vigenteDesde: data(desde),
});
const linha = (categoriaId: string, percentual: string): RecorrenciaEmEdicao['rateio'][number] => ({
  categoriaId,
  centroDeCustoId: null,
  percentual: pct(percentual),
});
const comDesconto = (desconto: string, descontoDias: number): ReturnType<typeof encargosAGravar> =>
  encargosAGravar({
    multa: pct('0'),
    jurosAoMes: pct('0'),
    desconto: Dinheiro.deTexto(desconto),
    descontoDias,
  });

const HOJE = data('2027-01-05');
/** Mensal de R$ 100,00 desde 31/01/2027, sem título gerado. */
const ATUAL: RecorrenciaEmEdicao = {
  tipo: 'receber',
  pessoa: { id: 'p1' },
  descricao: 'Aluguel',
  contaPrevistaId: 'c1',
  competencia: 'mes_do_vencimento',
  rateio: [linha('a', '50'), linha('b', '50')],
  encargos: encargosAGravar(null),
  frequencia: 'mensal',
  intervalo: null,
  diaDeReferencia: null,
  inicio: data('2027-01-31'),
  fim: null,
  ocorrenciasMax: null,
  antecedenciaDias: 5,
  proximaData: data('2027-01-31'),
  ocorrenciasGeradas: 0,
  valores: [valor('100.00', '2027-01-31')],
};

const planejar = (
  pedido: PedidoDeEdicaoDaRecorrencia,
  troca: Partial<RecorrenciaEmEdicao> = {},
): PlanoDaEdicaoDaRecorrencia | null => planejarEdicaoDaRecorrencia({ ...ATUAL, ...troca }, pedido, HOJE);

function plano(...args: Parameters<typeof planejar>): PlanoDaEdicaoDaRecorrencia {
  const planejado = planejar(...args);
  if (planejado === null) throw new Error('sem mudança');
  return planejado;
}

function recusa(...args: Parameters<typeof planejar>): unknown {
  try {
    return planejar(...args);
  } catch (erro) {
    if (!(erro instanceof ErroRegra)) throw erro;
    return [erro.codigo, erro.detalhes];
  }
}

describe('o que mudou', () => {
  it('compara valores, não presença: o mesmo conteúdo não muda nada', () => {
    const igual: PedidoDeEdicaoDaRecorrencia = {
      pessoaId: 'p1',
      descricao: 'Aluguel',
      contaPrevistaId: 'c1',
      rateio: [linha('a', '50.0000'), linha('b', '50')],
      encargos: { multa: pct('0'), jurosAoMes: pct('0.0000') },
      intervalo: null,
      inicio: data('2027-01-31'),
      fim: null,
      antecedenciaDias: 5,
    };
    expect(planejar(igual)).toBeNull();
    expect(planejar({})).toBeNull();
  });

  it('a ordem das linhas do rateio conta: a última leva o resto', () => {
    const { alterados, sensivel } = plano({ rateio: [linha('b', '50'), linha('a', '50')] });
    expect([alterados, sensivel]).toEqual([['rateio'], true]);
  });

  it.each<[PedidoDeEdicaoDaRecorrencia, boolean, boolean]>([
    [{ descricao: 'Outra' }, false, false],
    [{ competencia: 'mes_anterior' }, false, false],
    [{ antecedenciaDias: 0 }, false, false],
    [{ contaPrevistaId: null }, false, true],
    [{ pessoaId: 'p2' }, true, true],
    [{ encargos: { multa: pct('2'), jurosAoMes: pct('0') } }, true, true],
    [{ fim: data('2027-12-31') }, true, true],
    [{ ocorrenciasMax: 3 }, true, true],
    [{ diaDeReferencia: 31 }, true, true],
  ])('D116 d, D118 e: %j → sensível %s, limpa o bloqueio %s', (pedido, sensivel, limpaBloqueio) => {
    expect(plano(pedido)).toMatchObject({ sensivel, limpaBloqueio });
  });
});

describe('próxima data (D118 b)', () => {
  const emMarco = { proximaData: data('2027-03-31') };

  it.each<[string, PedidoDeEdicaoDaRecorrencia, string]>([
    ['início novo leva para ele', { inicio: data('2027-02-10') }, '2027-02-10'],
    [
      'a cada 15 dias, a primeira a partir da marcada',
      { frequencia: 'personalizada', intervalo: { unidade: 'dias', quantidade: 15 } },
      '2027-04-01',
    ],
    ['anual, a partir da marcada', { frequencia: 'anual' }, '2028-01-31'],
    ['término com a data dentro', { fim: data('2027-03-31') }, '2027-03-31'],
    ['o resto não mexe', { descricao: 'Outra' }, '2027-03-31'],
  ])('%s', (_caso, pedido, esperada) => {
    expect(plano(pedido, emMarco).proximaData.paraTexto()).toBe(esperada);
  });

  it('término sem nenhuma data restante é recusado, pela data ou pela quantidade', () => {
    const semData = ['recorrencia_invalida', { motivo: 'termino_sem_proxima_data' }];
    expect(recusa({ fim: data('2027-03-30') }, emMarco)).toEqual(semData);
    expect(recusa({ ocorrenciasMax: 2 }, { ...emMarco, ocorrenciasGeradas: 2 })).toEqual(semData);
    expect(plano({ ocorrenciasMax: 3 }, { ...emMarco, ocorrenciasGeradas: 2 }).campos.ocorrenciasMax).toBe(3);
  });

  it('sem data marcada é erro de programação', () => {
    expect(() => proximaDataMarcada({ proximaData: null })).toThrow('sem próxima data');
  });
});

describe('datas', () => {
  it('D117 e: com título gerado, diz quais campos não mudam', () => {
    const pedido: PedidoDeEdicaoDaRecorrencia = {
      inicio: data('2027-02-01'),
      frequencia: 'anual',
      fim: HOJE,
    };
    const campos = ['frequencia', 'inicio'];
    expect(recusa(pedido, { ocorrenciasGeradas: 1 })).toEqual(['recorrencia_com_titulos', { campos }]);
  });

  it('D117 b: a janela do início só vale quando ele muda', () => {
    const passada = { inicio: data('2026-12-31'), proximaData: data('2027-01-31') };
    const valores = [valor('100.00', '2026-12-31')];
    expect(plano({ ocorrenciasMax: 5 }, { ...passada, valores }).proximaData.paraTexto()).toBe('2027-01-31');
    const noPassado = ['recorrencia_invalida', { motivo: 'inicio_no_passado' }];
    expect(recusa({ inicio: data('2027-01-04') })).toEqual(noPassado);
  });
});

describe('valores', () => {
  it('D118 c: só o início mais cedo que o primeiro valor o leva junto', () => {
    expect(plano({ inicio: HOJE }).valorDoInicio).toEqual(valor('100.00', '2027-01-05'));
    expect(plano({ inicio: data('2027-02-28') }).valorDoInicio).toBeNull();
  });

  it('com 120 valores, não há vaga para o do início; sem nenhum, é erro de programação', () => {
    const valores = Array.from({ length: 120 }, (_nada, dia) => ({
      ...valor('100.00', '2027-01-31'),
      vigenteDesde: ATUAL.inicio.somarDias(dia),
    }));
    expect(recusa({ inicio: HOJE }, { valores })).toEqual(['recorrencia_limite_de_valores', { limite: 120 }]);
    expect(() => planejar({ inicio: HOJE }, { valores: [] })).toThrow('sem nenhum valor');
  });

  it('D118 d: o desconto é menor que todo valor ainda a usar, e os que já passaram não contam', () => {
    const valores = [
      valor('10.00', '2027-01-31'),
      valor('80.00', '2027-02-28'),
      valor('60.00', '2027-06-30'),
    ];
    const emMarco = { valores, proximaData: data('2027-03-31') };
    const encargos = (desconto: string): PedidoDeEdicaoDaRecorrencia => ({
      encargos: {
        multa: pct('0'),
        jurosAoMes: pct('0'),
        desconto: Dinheiro.deTexto(desconto),
        descontoDias: 0,
      },
    });
    expect(plano(encargos('59.99'), emMarco).campos.encargos.desconto.centavos).toBe(5999n);
    const grande = ['encargos_invalidos', { motivo: 'desconto_maior_que_parcela' }];
    expect(recusa(encargos('60.00'), emMarco)).toEqual(grande);
  });

  it('D118 d: o rateio dá 1 centavo por linha em todo valor ainda a usar', () => {
    const valores = [valor('100.00', '2027-01-31'), valor('1.00', '2027-06-30')];
    const rateio = [linha('a', '0.1'), linha('b', '99.9')];
    expect(recusa({ rateio }, { valores })).toEqual(['rateio_linha_sem_valor', {}]);
    expect(plano({ rateio }).alterados).toEqual(['rateio']);
  });

  it('D118 d: mudando o início, os valores a usar contam da próxima data nova', () => {
    const grande = ['encargos_invalidos', { motivo: 'desconto_maior_que_parcela' }];
    const valores = [valor('10.00', '2027-01-31'), valor('100.00', '2027-02-28')];
    const encargos = comDesconto('50.00', 0);
    const emFevereiro = { inicio: data('2027-02-28'), proximaData: data('2027-02-28'), valores };
    expect(recusa({ inicio: ATUAL.inicio }, { ...emFevereiro, encargos })).toEqual(grande);
    expect(plano({ inicio: data('2027-02-28') }, { valores, encargos }).alterados).toEqual(['inicio']);

    const rateio = [linha('a', '0.01'), linha('b', '99.99')];
    const semCentavo = ['rateio_linha_sem_valor', {}];
    expect(recusa({ inicio: ATUAL.inicio }, { ...emFevereiro, rateio })).toEqual(semCentavo);
  });

  it('D118 g: a receber, só voltar a próxima data para quando valia menos é reduzir o valor', () => {
    const valores = [valor('100.00', '2027-02-10'), valor('1500.00', '2027-03-10')];
    const emMarco = { inicio: data('2027-03-10'), proximaData: data('2027-03-10'), valores };
    const volta = (inicio: string, troca: Partial<RecorrenciaEmEdicao> = {}): boolean =>
      plano({ inicio: data(inicio) }, { ...emMarco, ...troca }).voltaAValorMenor;
    expect([volta('2027-03-09'), volta('2027-01-31')]).toEqual([true, true]);
    expect([volta('2027-03-11'), volta('2027-03-09', { tipo: 'pagar' })]).toEqual([false, false]);
    const jaMenor = { ...emMarco, inicio: data('2027-03-09'), proximaData: data('2027-03-09') };
    expect(plano({ inicio: data('2027-03-08') }, jaMenor).voltaAValorMenor).toBe(false);
  });

  it('D117 h: o prazo do desconto cabe na antecedência, mesmo mudando só ela', () => {
    const encargos = comDesconto('5.00', 5);
    const cedo = ['encargos_invalidos', { motivo: 'desconto_antes_da_geracao' }];
    expect(recusa({ antecedenciaDias: 4 }, { encargos })).toEqual(cedo);
    expect(plano({ antecedenciaDias: 6 }, { encargos }).sensivel).toBe(false);
  });
});

describe('datas vencidas que a edição deixa para trás (D121 f)', () => {
  const vencida = {
    inicio: data('2026-11-30'),
    proximaData: data('2026-11-30'),
    valores: [valor('100.00', '2026-11-30')],
  };
  const puladas = (pedido: PedidoDeEdicaoDaRecorrencia, troca: Partial<RecorrenciaEmEdicao> = {}): string[] =>
    plano(pedido, { ...vencida, ...troca }).puladas.primeiras.map((pulada) => pulada.paraTexto());

  it('o início de hoje em diante pula as que já venceram, e não as que ainda vão vencer', () => {
    expect(puladas({ inicio: HOJE })).toEqual(['2026-11-30', '2026-12-30']);
    expect(puladas({ inicio: data('2027-06-01') })).toEqual(['2026-11-30', '2026-12-30']);
  });

  it('trocar a frequência pula só até a próxima data nova', () => {
    const semanal: PedidoDeEdicaoDaRecorrencia = { frequencia: 'semanal' };
    expect(puladas(semanal, { proximaData: data('2026-12-30') })).toEqual(['2026-12-30']);
    expect(puladas(semanal)).toEqual([]);
  });

  it('marcada de hoje em diante, ou próxima data que não muda: nenhuma', () => {
    const deHoje = { inicio: HOJE, proximaData: HOJE, valores: [valor('100.00', '2027-01-05')] };
    expect(puladas({ inicio: data('2027-02-01') }, deHoje)).toEqual([]);
    expect(puladas({ descricao: 'Outra' })).toEqual([]);
  });
});
