import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { AlterarValorValidator } from '../validators/alterar-valor.validator.js';
import { CorrigirValorValidator } from '../validators/corrigir-valor.validator.js';
import { DecidirDataValidator } from '../validators/decidir-data.validator.js';
import { EditarRecorrenciaValidator } from '../validators/editar-recorrencia.validator.js';
import { MudarEstadoValidator } from '../validators/mudar-estado.validator.js';

const editar = new EditarRecorrenciaValidator();
const alterar = new AlterarValorValidator();
const corrigir = new CorrigirValorValidator();

describe('EditarRecorrenciaValidator', () => {
  it('ausente fica ausente, e nulo fica nulo', () => {
    const entrada = editar.validar({ versao: 2, fim: null, ocorrenciasMax: 3 });
    expect(entrada).toEqual({ versao: 2, fim: null, ocorrenciasMax: 3 });
  });

  it.each([
    ['tipo', { versao: 1, tipo: 'pagar', descricao: 'x' }],
    ['valor', { versao: 1, valor: '10.00', descricao: 'x' }],
    ['sem versão', { descricao: 'x' }],
    ['só a versão', { versao: 1 }],
    ['só a justificativa', { versao: 1, justificativa: 'Uma justificativa' }],
    ['descrição nula', { versao: 1, descricao: null }],
    ['rateio vazio', { versao: 1, rateio: [] }],
    ['antecedência de 91 dias', { versao: 1, antecedenciaDias: 91 }],
    ['361 títulos', { versao: 1, ocorrenciasMax: 361 }],
  ])('400: %s', (_caso, corpo) => {
    expect(() => editar.validar(corpo)).toThrow(ErroValidacao);
  });
});

describe('valor', () => {
  it('vira Dinheiro e DataDeNegocio', () => {
    const entrada = alterar.validar({ versao: 1, valor: '10.5', vigenteDesde: '2027-02-28' });
    expect([entrada.valor.centavos, entrada.vigenteDesde.paraTexto()]).toEqual([1050n, '2027-02-28']);
  });

  it.each([
    [{ versao: 1, valor: 10, vigenteDesde: '2027-02-28' }],
    [{ versao: 1, valor: '10', vigenteDesde: '2027-02-30' }],
    [{ versao: 1, valor: '10' }],
  ])('400 ao incluir: %j', (corpo) => {
    expect(() => alterar.validar(corpo)).toThrow(ErroValidacao);
  });

  it('a correção não aceita a vigência', () => {
    expect(() => corrigir.validar({ versao: 1, valor: '10', vigenteDesde: '2027-02-28' })).toThrow(
      ErroValidacao,
    );
  });
});

describe('estado e data (S8.3c)', () => {
  const estado = new MudarEstadoValidator();
  const decidir = new DecidirDataValidator();
  const data = '2027-02-28';

  it('a justificativa é aparada, e a falta dela passa: quem exige é o service', () => {
    expect(estado.validar({ versao: 1, justificativa: '  Férias  ' })).toEqual({
      versao: 1,
      justificativa: 'Férias',
    });
    expect(estado.validar({ versao: 1 })).toEqual({ versao: 1 });
    expect(decidir.validar({ versao: 1, data }).data.paraTexto()).toBe(data);
  });

  it.each([
    ['sem versão', {}],
    ['campo a mais', { versao: 1, status: 'pausada' }],
    ['justificativa de 501', { versao: 1, justificativa: 'x'.repeat(501) }],
  ])('400 no estado: %s', (_caso, corpo) => {
    expect(() => estado.validar(corpo)).toThrow(ErroValidacao);
  });

  it.each([
    ['sem data', { versao: 1 }],
    ['sem versão', { data }],
    ['data que não existe', { versao: 1, data: '2027-02-30' }],
    ['campo a mais', { versao: 1, data, proximaData: data }],
  ])('400 na data: %s', (_caso, corpo) => {
    expect(() => decidir.validar(corpo)).toThrow(ErroValidacao);
  });
});
