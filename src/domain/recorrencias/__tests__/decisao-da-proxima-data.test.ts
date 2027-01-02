// S8.3c · D119: retomar, pular e confirmar, só com datas.
import { describe, expect, it } from 'vitest';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { datasPuladas } from '../datas-puladas.js';
import {
  dataDoProximoTitulo,
  exigirConfirmavel,
  proximaDataAoPular,
  proximaDataAoPularAtrasadas,
  proximaDataAoRetomar,
  type RecorrenciaComProximaData,
} from '../decisao-da-proxima-data.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const MENSAL: RecorrenciaComProximaData = {
  status: 'ativa',
  frequencia: 'mensal',
  intervalo: null,
  diaDeReferencia: null,
  inicio: data('2027-01-31'),
  fim: null,
  ocorrenciasMax: null,
  ocorrenciasGeradas: 0,
  proximaData: data('2027-01-31'),
  bloqueio: null,
};
const mensal = (troca: Partial<RecorrenciaComProximaData> = {}): RecorrenciaComProximaData => ({
  ...MENSAL,
  ...troca,
});
const diaria = { frequencia: 'personalizada', intervalo: { unidade: 'dias', quantidade: 1 } } as const;
const recusa = (codigo: string, detalhes: object): unknown => expect.objectContaining({ codigo, detalhes });

describe('retomar (D119 c)', () => {
  const pausada = (troca: Partial<RecorrenciaComProximaData> = {}): RecorrenciaComProximaData =>
    mensal({ status: 'pausada', ...troca });
  const retomada = (recorrencia: RecorrenciaComProximaData, hoje: string): string | null =>
    proximaDataAoRetomar(recorrencia, data(hoje))?.paraTexto() ?? null;

  it.each([
    ['antes da marcada: segue nela', '2027-01-15', '2027-01-31'],
    ['no dia dela: ainda vale', '2027-01-31', '2027-01-31'],
    ['no dia seguinte: o fim do mês curto', '2027-02-01', '2027-02-28'],
    ['depois do mês curto: volta ao 31', '2027-03-01', '2027-03-31'],
  ])('%s', (_caso, hoje, esperada) => {
    expect(retomada(pausada(), hoje)).toBe(esperada);
  });

  it('a marcada no futuro, já depois das geradas, não volta', () => {
    const adiantada = pausada({ proximaData: data('2027-04-30'), ocorrenciasGeradas: 3 });
    expect(retomada(adiantada, '2027-02-10')).toBe('2027-04-30');
  });

  it('o fim que passou na pausa não deixa data; no próprio dia, ainda deixa', () => {
    const comFim = pausada({ fim: data('2027-03-31') });
    expect([retomada(comFim, '2027-03-31'), retomada(comFim, '2027-04-01')]).toEqual(['2027-03-31', null]);
  });

  it('a quantidade conta só as geradas; cancelada não tem data', () => {
    const faltaUma = pausada({ ocorrenciasMax: 2, ocorrenciasGeradas: 1 });
    expect(retomada(faltaUma, '2030-01-01')).toBe('2030-01-31');
    expect(retomada(pausada({ status: 'cancelada', proximaData: null }), '2027-01-01')).toBeNull();
  });

  it('o próximo título: na pausada, o de quando retomaria hoje; na ativa, o da marcada (D119 g)', () => {
    const proximo = (recorrencia: RecorrenciaComProximaData): string | undefined =>
      dataDoProximoTitulo(recorrencia, data('2027-03-01'))?.paraTexto();
    expect([proximo(pausada()), proximo(mensal())]).toEqual(['2027-03-31', '2027-01-31']);
    expect(proximo(pausada({ fim: data('2027-03-30') }))).toBeUndefined();
    expect(proximaDataAoRetomar(mensal(), data('2027-03-01'))).toBeNull();
  });

  it('puladas: da marcada, inclusive, à nova, exclusive, até o limite', () => {
    const puladas = (ate: string): string[] =>
      datasPuladas(mensal(), data(ate)).primeiras.map((pulada) => pulada.paraTexto());
    expect(puladas('2027-04-30')).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
    expect([puladas('2027-01-31'), puladas('2026-12-01')]).toEqual([[], []]);
    const nenhuma = { primeiras: [], haMais: false, total: 0, ultima: null };
    expect(datasPuladas(mensal(), null)).toEqual(nenhuma);
    expect(datasPuladas(mensal({ status: 'cancelada', proximaData: null }), data('2028-01-01'))).toEqual(
      nenhuma,
    );
  });

  it('puladas: a partir de 100, conta sem listar, e diz a última; não passa da data final', () => {
    const resumo = (ate: string, troca: Partial<RecorrenciaComProximaData> = {}): unknown[] => {
      const { primeiras, haMais, total, ultima } = datasPuladas(mensal(troca), data(ate));
      return [primeiras.length, haMais, total, ultima?.paraTexto()];
    };
    expect(resumo('2027-05-11', diaria)).toEqual([100, false, 100, '2027-05-10']);
    expect(resumo('2027-05-12', diaria)).toEqual([100, true, 101, '2027-05-11']);
    expect(resumo('2029-01-31', diaria)).toEqual([100, true, 731, '2029-01-30']);
    expect(resumo('9999-01-31')).toEqual([100, true, 95_664, '9998-12-31']);
    const fim = data('2027-03-31');
    expect(resumo('2030-01-01', { fim })).toEqual([3, false, 3, '2027-03-31']);
    expect(resumo('2027-06-01', { proximaData: data('2027-03-31') })).toEqual([3, false, 3, '2027-05-31']);
  });
});

describe('pular (D119 e)', () => {
  const aoPular = (recorrencia: RecorrenciaComProximaData, qual = '2027-01-31'): string | null =>
    proximaDataAoPular(recorrencia, data(qual))?.paraTexto() ?? null;

  it('vai para a seguinte, com ou sem bloqueio; o dia 31 volta depois do mês curto', () => {
    const bloqueio = { codigo: 'conta_inativa' };
    expect([aoPular(mensal()), aoPular(mensal({ bloqueio }))]).toEqual(['2027-02-28', '2027-02-28']);
    expect(aoPular(mensal({ proximaData: data('2027-02-28') }), '2027-02-28')).toBe('2027-03-31');
  });

  it('a última pela data final não deixa outra; pela quantidade, a pulada não conta', () => {
    expect(aoPular(mensal({ fim: data('2027-02-27') }))).toBeNull();
    expect(aoPular(mensal({ fim: data('2027-02-28') }))).toBe('2027-02-28');
    expect(aoPular(mensal({ ocorrenciasMax: 1 }))).toBe('2027-02-28');
  });

  it.each(['pausada', 'cancelada', 'encerrada'] as const)('%s → 422, antes de conferir a data', (status) => {
    const outra = (): unknown => aoPular(mensal({ status }), '2027-02-28');
    expect(outra).toThrow(recusa('recorrencia_nao_ativa', { status }));
  });

  it('outra data → 409 com a próxima', () => {
    const esperado = recusa('recorrencia_data_divergente', { proximaData: '2027-01-31' });
    expect(() => aoPular(mensal(), '2027-02-28')).toThrow(esperado);
  });
});

describe('pular as atrasadas (D121 c)', () => {
  const bloqueio = { codigo: 'atraso_a_conferir' };
  const aoPular = (hoje: string, troca: Partial<RecorrenciaComProximaData> = {}): string | null =>
    proximaDataAoPularAtrasadas(mensal({ bloqueio, ...troca }), data(hoje))?.paraTexto() ?? null;

  it('a primeira de hoje em diante, inclusive a de hoje', () => {
    expect([aoPular('2027-04-30'), aoPular('2027-05-01')]).toEqual(['2027-04-30', '2027-05-31']);
  });

  it('a quantidade conta só as geradas; a data final não anda, e pode não sobrar nenhuma', () => {
    expect(aoPular('2030-01-01', { ocorrenciasMax: 2, ocorrenciasGeradas: 1 })).toBe('2030-01-31');
    const fim = data('2027-04-30');
    expect([aoPular('2027-04-30', { fim }), aoPular('2027-05-01', { fim })]).toEqual(['2027-04-30', null]);
  });

  it('sem esse bloqueio → 422', () => {
    const semAtraso = recusa('recorrencia_sem_atraso_a_conferir', {});
    for (const outro of [null, { codigo: 'possivel_duplicidade' }]) {
      expect(() => aoPular('2027-05-01', { bloqueio: outro })).toThrow(semAtraso);
    }
  });
});

describe('confirmar duplicidade (D119 f)', () => {
  const confirmar =
    (bloqueio: RecorrenciaComProximaData['bloqueio'], qual = '2027-01-31') =>
    (): void => {
      exigirConfirmavel(mensal({ bloqueio }), data(qual));
    };

  it('só com o bloqueio de duplicidade, e para a próxima data', () => {
    const duplicidade = { codigo: 'possivel_duplicidade' };
    expect(confirmar(duplicidade)).not.toThrow();
    const semNada = recusa('recorrencia_sem_duplicidade_a_confirmar', {});
    for (const bloqueio of [null, { codigo: 'conta_inativa' }]) expect(confirmar(bloqueio)).toThrow(semNada);
    const outra = recusa('recorrencia_data_divergente', { proximaData: '2027-01-31' });
    expect(confirmar(duplicidade, '2027-02-28')).toThrow(outra);
  });
});
