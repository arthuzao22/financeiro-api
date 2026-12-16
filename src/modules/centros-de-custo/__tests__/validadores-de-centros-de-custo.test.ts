import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { AlterarCentroDeCustoValidator } from '../validators/alterar-centro-de-custo.validator.js';
import { CriarCentroDeCustoValidator } from '../validators/criar-centro-de-custo.validator.js';
import { IdDoCentroDeCustoValidator } from '../validators/id-do-centro-de-custo.validator.js';
import { ListarCentrosDeCustoValidator } from '../validators/listar-centros-de-custo.validator.js';
import { MoverCentroDeCustoValidator } from '../validators/mover-centro-de-custo.validator.js';
import { VersaoDoCentroDeCustoValidator } from '../validators/versao-do-centro-de-custo.validator.js';

const ID = '019b0000-0000-7000-8000-000000000001';
const CENTRO = { codigo: 'ADM.RH', nome: '  Recursos humanos  ', paiId: ID };

function recusa(validar: () => unknown): void {
  expect(validar).toThrow(ErroValidacao);
}

describe('CriarCentroDeCustoValidator', () => {
  const validador = new CriarCentroDeCustoValidator();

  it('aceita o corpo completo, apara o nome e aceita paiId null (raiz)', () => {
    expect(validador.validar(CENTRO)).toEqual({ ...CENTRO, nome: 'Recursos humanos' });
    expect(validador.validar({ ...CENTRO, paiId: null }).paiId).toBeNull();
  });

  it.each(['A', '1', 'a.b_c-d', 'X'.repeat(40)])('aceita o código %s', (codigo) => {
    expect(validador.validar({ ...CENTRO, codigo }).codigo).toBe(codigo);
  });

  it.each([
    ['campo desconhecido', { ...CENTRO, natureza: 'despesa' }],
    ['ativo no corpo (nasce ativo)', { ...CENTRO, ativo: false }],
    ['sem paiId (obrigatório, null na raiz)', { codigo: 'A', nome: 'A' }],
    ['sem código', { nome: 'A', paiId: null }],
    ['sem nome', { codigo: 'A', paiId: null }],
    ['código começando por ponto', { ...CENTRO, codigo: '.A' }],
    ['código começando por hífen', { ...CENTRO, codigo: '-A' }],
    ['código com espaço', { ...CENTRO, codigo: 'A B' }],
    ['código com barra', { ...CENTRO, codigo: 'A/B' }],
    ['código vazio', { ...CENTRO, codigo: '' }],
    ['código com 41 caracteres', { ...CENTRO, codigo: 'X'.repeat(41) }],
    ['nome vazio', { ...CENTRO, nome: '   ' }],
    ['nome com 101 caracteres', { ...CENTRO, nome: 'n'.repeat(101) }],
    ['paiId que não é uuid', { ...CENTRO, paiId: 'abc' }],
  ])('recusa %s', (_caso, corpo) => {
    recusa(() => validador.validar(corpo));
  });
});

describe('AlterarCentroDeCustoValidator (PATCH)', () => {
  const validador = new AlterarCentroDeCustoValidator();

  it('aceita só o nome ou só o código, com a versão', () => {
    expect(validador.validar({ versao: 2, nome: ' Novo ' })).toEqual({ versao: 2, nome: 'Novo' });
    expect(validador.validar({ versao: 2, codigo: 'B' })).toEqual({ versao: 2, codigo: 'B' });
  });

  it.each([
    ['vazio (só a versão)', { versao: 1 }],
    ['sem versão', { nome: 'X' }],
    ['paiId (muda só por mover)', { versao: 1, paiId: null }],
    ['paiId junto com nome', { versao: 1, nome: 'X', paiId: ID }],
    ['ativo (muda só por ativar/desativar)', { versao: 1, ativo: false }],
    ['código inválido', { versao: 1, codigo: '_x' }],
    ['versão zero', { versao: 0, nome: 'X' }],
    ['versão em texto', { versao: '1', nome: 'X' }],
  ])('recusa %s', (_caso, corpo) => {
    recusa(() => validador.validar(corpo));
  });
});

describe('MoverCentroDeCustoValidator', () => {
  const validador = new MoverCentroDeCustoValidator();

  it('aceita o novo pai ou null (raiz)', () => {
    expect(validador.validar({ versao: 1, paiId: ID })).toEqual({ versao: 1, paiId: ID });
    expect(validador.validar({ versao: 1, paiId: null })).toEqual({ versao: 1, paiId: null });
  });

  it.each([
    ['sem paiId', { versao: 1 }],
    ['campo desconhecido', { versao: 1, paiId: null, codigo: 'X' }],
    ['paiId que não é uuid', { versao: 1, paiId: 'raiz' }],
  ])('recusa %s', (_caso, corpo) => {
    recusa(() => validador.validar(corpo));
  });
});

describe('VersaoDoCentroDeCustoValidator (ativar e desativar)', () => {
  const validador = new VersaoDoCentroDeCustoValidator();

  it('aceita só a versão e recusa campo a mais ou a falta dela', () => {
    expect(validador.validar({ versao: 3 })).toEqual({ versao: 3 });
    recusa(() => validador.validar({ versao: 3, ativo: true }));
    recusa(() => validador.validar({}));
  });
});

describe('ListarCentrosDeCustoValidator e IdDoCentroDeCustoValidator', () => {
  it('?ativo=true|false vira booleano; sem filtro fica undefined; outro valor ou parâmetro recusa', () => {
    const validador = new ListarCentrosDeCustoValidator();
    expect(validador.validar({ ativo: 'true' })).toEqual({ ativo: true });
    expect(validador.validar({ ativo: 'false' })).toEqual({ ativo: false });
    expect(validador.validar({}).ativo).toBeUndefined();
    recusa(() => validador.validar({ ativo: 'sim' }));
    recusa(() => validador.validar({ pagina: '1' }));
  });

  it(':id precisa ser uuid', () => {
    const validador = new IdDoCentroDeCustoValidator();
    expect(validador.validar({ id: ID })).toEqual({ id: ID });
    recusa(() => validador.validar({ id: '123' }));
  });
});
