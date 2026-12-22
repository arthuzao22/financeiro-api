import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { AlterarRegraDeAprovacaoValidator } from '../validators/alterar-regra-de-aprovacao.validator.js';
import { CriarRegraDeAprovacaoValidator } from '../validators/criar-regra-de-aprovacao.validator.js';
import { IdDaRegraDeAprovacaoValidator } from '../validators/id-da-regra-de-aprovacao.validator.js';
import { ListarRegrasDeAprovacaoValidator } from '../validators/listar-regras-de-aprovacao.validator.js';

const ID = '019b0000-0000-7000-8000-00000000000a';
const ids = (quantos: number): string[] =>
  Array.from({ length: quantos }, (_, i) => `019b0000-0000-7000-8000-${String(i).padStart(12, '0')}`);
const NIVEL = { aprovacoesMinimas: 1, papel: 'aprovador' };
const REGRA = { nome: 'Marketing', niveis: [NIVEL] };

const recusa = (validar: () => unknown): void => {
  expect(validar).toThrow(ErroValidacao);
};

/** Defeitos de formato dos campos, iguais no POST e no PATCH. */
const FORMATO_INVALIDO: readonly [string, object][] = [
  ['nome vazio', { nome: '  ' }],
  ['nome com controle', { nome: 'a\u0000b' }],
  ['prioridade fracionada', { prioridade: 1.5 }],
  ['prioridade negativa', { prioridade: -1 }],
  ['prioridade acima do teto (int4)', { prioridade: 2_147_483_648 }],
  ['ativo nulo', { ativo: null }],
  ['mínimo negativo', { valorMinimo: '-1.00' }],
  ['mínimo como número', { valorMinimo: 5000 }],
  ['máximo zero', { valorMaximo: '0.00' }],
  ['máximo negativo', { valorMaximo: '-1' }],
  ['máximo fora de numeric(15,2)', { valorMaximo: '10000000000000.00' }],
  ['categoria que não é uuid', { categoriaIds: ['x'] }],
  ['categoria repetida em outra caixa', { categoriaIds: [ID, ID.toUpperCase()] }],
  ['101 categorias', { categoriaIds: ids(101) }],
  ['101 centros', { centroDeCustoIds: ids(101) }],
  ['centro repetido', { centroDeCustoIds: [ID, ID] }],
  ['11 níveis', { niveis: Array.from({ length: 11 }, () => NIVEL) }],
  ['nível com ordem', { niveis: [{ ...NIVEL, ordem: 1 }] }],
  ['nível sem mínimo', { niveis: [{ papel: 'aprovador' }] }],
  ['mínimo de aprovações 51', { niveis: [{ ...NIVEL, aprovacoesMinimas: 51 }] }],
  ['mínimo de aprovações fracionado', { niveis: [{ ...NIVEL, aprovacoesMinimas: 1.5 }] }],
  ['papel desconhecido', { niveis: [{ aprovacoesMinimas: 1, papel: 'gestor_grupo' }] }],
  ['51 pessoas', { niveis: [{ aprovacoesMinimas: 1, usuarioIds: ids(51) }] }],
  [
    'pessoa repetida em outra caixa',
    { niveis: [{ aprovacoesMinimas: 1, usuarioIds: [ID, ID.toUpperCase()] }] },
  ],
  ['campo desconhecido', { status: 'ativo' }],
];

describe('CriarRegraDeAprovacaoValidator', () => {
  const validador = new CriarRegraDeAprovacaoValidator();

  it('preenche os padrões', () => {
    expect(validador.validar(REGRA)).toEqual({
      nome: 'Marketing',
      prioridade: 0,
      ativo: true,
      tipoTitulo: 'pagar',
      valorMinimo: null,
      valorMaximo: null,
      categoriaIds: [],
      centroDeCustoIds: [],
      niveis: [{ aprovacoesMinimas: 1, usuarioIds: [], papel: 'aprovador' }],
    });
  });

  it('valores viram Dinheiro (mínimo zero vale) e ids ficam em minúsculas', () => {
    const maiusculo = ID.toUpperCase();
    const entrada = validador.validar({
      ...REGRA,
      valorMinimo: '0',
      valorMaximo: '5000.5',
      categoriaIds: [maiusculo],
      niveis: [{ aprovacoesMinimas: 1, usuarioIds: [maiusculo] }],
    });
    expect(entrada.valorMinimo?.paraDecimal()).toBe('0.00');
    expect(entrada.valorMaximo?.paraDecimal()).toBe('5000.50');
    expect(entrada.categoriaIds).toEqual([ID]);
    expect(entrada.niveis).toEqual([{ aprovacoesMinimas: 1, usuarioIds: [ID], papel: null }]);
  });

  it('defeito que é do domínio (422) passa: sem níveis, mínimo 0, pessoas e papel, faixa invertida', () => {
    const niveis = [{ aprovacoesMinimas: 0, usuarioIds: [ID], papel: 'aprovador' }];
    expect(validador.validar({ ...REGRA, niveis }).niveis).toHaveLength(1);
    expect(validador.validar({ ...REGRA, niveis: [] }).niveis).toEqual([]);
    expect(() => validador.validar({ ...REGRA, valorMinimo: '2', valorMaximo: '1' })).not.toThrow();
  });

  it.each([
    ...FORMATO_INVALIDO,
    ['título a receber', { tipoTitulo: 'receber' }],
    ['sem nome', { nome: undefined }],
    ['sem niveis', { niveis: undefined }],
  ] as const)('recusa %s', (_caso, campos) => {
    recusa(() => validador.validar({ ...REGRA, ...campos }));
  });
});

describe('AlterarRegraDeAprovacaoValidator (PATCH)', () => {
  const validador = new AlterarRegraDeAprovacaoValidator();

  it('ausente continua ausente (nenhum padrão entra); null tira o limite', () => {
    expect(validador.validar({ versao: 2, ativo: false })).toEqual({ versao: 2, ativo: false });
    expect(validador.validar({ versao: 2, valorMinimo: null })).toEqual({ versao: 2, valorMinimo: null });
  });

  it.each(FORMATO_INVALIDO)('recusa %s', (_caso, campos) => {
    recusa(() => validador.validar({ versao: 1, ...campos }));
  });

  it.each([
    ['sem versao', { nome: 'A' }],
    ['só a versao', { versao: 1 }],
    ['versao zero', { versao: 0, nome: 'A' }],
    ['tipoTitulo (não muda)', { versao: 1, tipoTitulo: 'pagar' }],
  ])('recusa %s', (_caso, corpo) => {
    recusa(() => validador.validar(corpo));
  });
});

describe('Id e filtro', () => {
  it('id em minúsculas; filtro de situação', () => {
    expect(new IdDaRegraDeAprovacaoValidator().validar({ id: ID.toUpperCase() })).toEqual({ id: ID });
    recusa(() => new IdDaRegraDeAprovacaoValidator().validar({ id: '1' }));
    const listar = new ListarRegrasDeAprovacaoValidator();
    expect(listar.validar({ ativo: 'false' }).ativo).toBe(false);
    expect(listar.validar({}).ativo).toBeUndefined();
    recusa(() => listar.validar({ ativo: '1' }));
  });
});
