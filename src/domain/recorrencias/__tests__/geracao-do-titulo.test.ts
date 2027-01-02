// S8.4 · o prazo, o título de cada data e as recusas que bloqueiam (D120).
import { describe, expect, it } from 'vitest';
import { ErroConflito, ErroRegra } from '../../../shared/errors/index.js';
import { montarTituloNovo } from '../../titulos/titulo-novo.js';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { Dinheiro } from '../../valores/dinheiro.js';
import { Percentual } from '../../valores/percentual.js';
import { bloqueioDaRecusa } from '../bloqueio-da-geracao.js';
import { encargosAGravar } from '../encargos-da-recorrencia.js';
import {
  atrasoSemLiberacao,
  dataAGerar,
  geraAgora,
  type ModeloDoTitulo,
  proximaDataAposGerar,
  type RecorrenciaAGerar,
  tituloDaData,
} from '../geracao-do-titulo.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const reais = (texto: string): Dinheiro => Dinheiro.deTexto(texto);

const RECORRENCIA: RecorrenciaAGerar = {
  status: 'ativa',
  frequencia: 'mensal',
  intervalo: null,
  diaDeReferencia: null,
  inicio: data('2027-01-31'),
  fim: null,
  ocorrenciasMax: null,
  ocorrenciasGeradas: 0,
  antecedenciaDias: 10,
  proximaData: data('2027-01-31'),
  bloqueio: null,
  atrasoLiberadoAte: null,
};

describe('dataAGerar (D120 a, b, e, f)', () => {
  const em = (hoje: string, troca: Partial<RecorrenciaAGerar> = {}): string | undefined =>
    dataAGerar({ ...RECORRENCIA, ...troca }, data(hoje))?.paraTexto();

  it('a partir da antecedência, e também atrasada', () => {
    expect(em('2027-01-20')).toBeUndefined();
    expect(em('2027-01-21')).toBe('2027-01-31');
    expect(em('2027-05-01')).toBe('2027-01-31');
  });

  it('só a ativa; a duplicidade e o atraso longo esperam a pessoa, e o cadastro inválido tenta de novo', () => {
    expect(em('2027-01-31', { status: 'pausada' })).toBeUndefined();
    expect(em('2027-01-31', { status: 'encerrada', proximaData: null })).toBeUndefined();
    expect(em('2027-01-31', { bloqueio: { codigo: 'possivel_duplicidade' } })).toBeUndefined();
    expect(em('2027-05-01', { bloqueio: { codigo: 'atraso_a_conferir' } })).toBeUndefined();
    const invalido = { bloqueio: { codigo: 'cadastro_invalido' } };
    expect(em('2027-01-31', invalido)).toBe('2027-01-31');
    expect(geraAgora({ ...RECORRENCIA, ...invalido }, data('2027-01-31'))).toBe(false);
  });
});

describe('atrasoSemLiberacao (D121 a, b)', () => {
  const em = (hoje: string, troca: Partial<RecorrenciaAGerar> = {}): boolean =>
    atrasoSemLiberacao({ ...RECORRENCIA, ...troca }, data('2027-01-31'), data(hoje));

  it('30 dias ainda sai sozinha; 31 espera a pessoa', () => {
    expect([em('2027-01-21'), em('2027-03-02'), em('2027-03-03')]).toEqual([false, false, true]);
  });

  it('a liberação vale até a data dela, inclusive, e não para as seguintes', () => {
    const liberada = (ate: string): boolean => em('2027-06-01', { atrasoLiberadoAte: data(ate) });
    expect([liberada('2027-01-30'), liberada('2027-01-31'), liberada('2027-05-01')]).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe('proximaDataAposGerar (D120 d)', () => {
  const apos = (troca: Partial<RecorrenciaAGerar>, dia: string): string | null =>
    proximaDataAposGerar({ ...RECORRENCIA, ...troca }, data(dia))?.paraTexto() ?? null;

  it('dia 31: o mês curto vence no último dia, e o seguinte volta ao 31', () => {
    expect(apos({}, '2027-01-31')).toBe('2027-02-28');
    expect(apos({ ocorrenciasGeradas: 1 }, '2027-02-28')).toBe('2027-03-31');
  });

  it('acaba pela quantidade, contando a que acabou de sair, e pela data final', () => {
    expect(apos({ ocorrenciasMax: 2 }, '2027-01-31')).toBe('2027-02-28');
    expect(apos({ ocorrenciasMax: 2, ocorrenciasGeradas: 1 }, '2027-02-28')).toBeNull();
    expect(apos({ fim: data('2027-02-27') }, '2027-01-31')).toBeNull();
  });

  it('data que a recorrência não produz é defeito, não bloqueio', () => {
    expect(() => apos({}, '2027-02-27')).toThrow('não é uma das datas');
    expect(() => apos({ ocorrenciasMax: 1, ocorrenciasGeradas: 1 }, '2027-02-28')).toThrow();
  });
});

describe('tituloDaData (D120 c)', () => {
  const MODELO: ModeloDoTitulo = {
    tipo: 'pagar',
    pessoa: { id: 'pessoa' },
    descricao: 'Aluguel',
    contaPrevistaId: 'conta',
    competencia: 'mes_do_vencimento',
    encargos: encargosAGravar(null),
    rateio: [
      { categoriaId: 'a', centroDeCustoId: null, percentual: Percentual.deTexto('66.6667') },
      { categoriaId: 'b', centroDeCustoId: 'c', percentual: Percentual.deTexto('33.3333') },
    ],
    valores: [
      { valor: reais('100.00'), vigenteDesde: data('2027-01-31') },
      { valor: reais('0.99'), vigenteDesde: data('2027-02-28') },
    ],
  };

  it('uma parcela na data, com o valor vigente nela, e o rateio fechando em centavos', () => {
    const titulo = tituloDaData(MODELO, data('2027-02-28'));
    expect(titulo).toMatchObject({ tipo: 'pagar', pessoaId: 'pessoa', contaPrevistaId: 'conta' });
    expect(titulo.competencia.paraTexto()).toBe('2027-02');
    const { parcelamento, rateio, encargos } = montarTituloNovo(titulo);
    expect(parcelamento.parcelas.map((p) => [p.valor.paraDecimal(), p.vencimento.paraTexto()])).toEqual([
      ['0.99', '2027-02-28'],
    ]);
    expect(rateio.linhas.map(({ valor }) => valor.paraDecimal())).toEqual(['0.66', '0.33']);
    expect(encargos.desconto.ehZero()).toBe(true);
    const anterior = montarTituloNovo(tituloDaData(MODELO, data('2027-02-27')));
    expect(anterior.parcelamento.total.paraDecimal()).toBe('100.00');
  });

  it('mês anterior a 31/03 é fevereiro; 5 centavos em 33,33/33,33/33,34 saem 2, 2 e 1', () => {
    const [a, b] = ['33.33', '33.34'].map((texto) => Percentual.deTexto(texto));
    if (a === undefined || b === undefined) throw new Error('faltou percentual');
    const rateio = [a, a, b].map((percentual, indice) => ({
      categoriaId: String(indice),
      centroDeCustoId: null,
      percentual,
    }));
    const valores = [{ valor: reais('0.05'), vigenteDesde: data('2027-01-31') }];
    const titulo = tituloDaData(
      { ...MODELO, competencia: 'mes_anterior', rateio, valores },
      data('2027-03-31'),
    );
    expect(titulo.competencia.paraTexto()).toBe('2027-02');
    const { linhas } = montarTituloNovo(titulo).rateio;
    expect(linhas.map(({ valor }) => valor.paraDecimal())).toEqual(['0.02', '0.02', '0.01']);
  });

  it('competência do mês anterior vira o ano, e o desconto acaba dias antes do vencimento', () => {
    const encargos = {
      multa: Percentual.deTexto('2'),
      jurosAoMes: Percentual.deTexto('1'),
      desconto: reais('10.00'),
      descontoDias: 5,
    };
    const titulo = tituloDaData({ ...MODELO, competencia: 'mes_anterior', encargos }, data('2027-01-31'));
    expect(titulo.competencia.paraTexto()).toBe('2026-12');
    const regra = montarTituloNovo(titulo).encargos;
    expect([regra.desconto.paraDecimal(), regra.descontoAte?.paraTexto()]).toEqual(['10.00', '2027-01-26']);
  });
});

describe('bloqueioDaRecusa: lista fechada', () => {
  it.each([
    ['possivel_duplicidade', 'possivel_duplicidade', 'duplicidade'],
    ['pessoa_inativa', 'cadastro_invalido', 'pessoa'],
    ['categoria_sintetica', 'cadastro_invalido', 'categoria'],
    ['centro_custo_inativo', 'cadastro_invalido', 'centro_de_custo'],
    ['conta_inativa', 'cadastro_invalido', 'conta'],
    ['rateio_linha_sem_valor', 'modelo_invalido', 'modelo'],
    ['encargos_invalidos', 'modelo_invalido', 'modelo'],
  ])('%s → %s (%s)', (recusa, codigo, pendencia) => {
    expect(bloqueioDaRecusa(new ErroRegra(recusa))).toEqual({ codigo, pendencia, recusa });
  });

  it('o resto é falha: outro código, outro tipo de erro', () => {
    expect(bloqueioDaRecusa(new ErroRegra('parcelamento_invalido'))).toBeNull();
    expect(bloqueioDaRecusa(new ErroConflito('pessoa_inativa'))).toBeNull();
    expect(bloqueioDaRecusa(new Error('pessoa_inativa'))).toBeNull();
  });
});
