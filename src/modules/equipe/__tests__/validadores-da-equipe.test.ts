import { describe, expect, it } from 'vitest';
import { PERMISSOES_DA_EMPRESA } from '../../../domain/permissoes/catalogo.js';
import { ErroValidacao } from '../../../shared/errors/index.js';
import type { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { AlterarMembroValidator } from '../validators/alterar-membro.validator.js';
import { ConvidarValidator } from '../validators/convidar.validator.js';
import { IdDoMembroValidator } from '../validators/id-do-membro.validator.js';
import { ListarEquipeValidator } from '../validators/listar-equipe.validator.js';
import { normalizarPermissoes, permissoesNasDuasListas } from '../validators/permissoes-do-membro.js';
import { VersaoDoMembroValidator } from '../validators/versao-do-membro.validator.js';

function erroDe<T>(validador: ValidadorEntrada<T>, dados: unknown): ErroValidacao {
  try {
    validador.validar(dados);
  } catch (erro) {
    if (erro instanceof ErroValidacao) return erro;
    throw erro;
  }
  throw new Error('era esperado ErroValidacao');
}

const ID = '019b0000-0000-7000-8000-000000000001';

describe('ConvidarValidator', () => {
  const validador = new ConvidarValidator();
  const base = { email: ' Pessoa@Teste.LOCAL ', nome: '  Pessoa  ', papel: 'operador' };

  it('normaliza e-mail (minúsculas, sem espaço) e nome; listas ausentes viram vazias', () => {
    expect(validador.validar(base)).toEqual({
      email: 'pessoa@teste.local',
      nome: 'Pessoa',
      papel: 'operador',
      permissoesExtra: [],
      permissoesNegadas: [],
    });
  });

  it('aceita listas disjuntas', () => {
    const entrada = validador.validar({
      ...base,
      permissoesExtra: ['dre.ver'],
      permissoesNegadas: ['titulos.ver'],
    });
    expect(entrada.permissoesExtra).toEqual(['dre.ver']);
    expect(entrada.permissoesNegadas).toEqual(['titulos.ver']);
  });

  it.each([
    ['sem e-mail', { nome: 'P', papel: 'leitura' }],
    ['sem nome', { email: 'p@teste.local', papel: 'leitura' }],
    ['sem papel', { email: 'p@teste.local', nome: 'P' }],
    ['papel de grupo', { ...base, papel: 'gestor_grupo' }],
    ['permissão de grupo', { ...base, permissoesExtra: ['grupo.consolidado.ver'] }],
    ['permissão desconhecida', { ...base, permissoesNegadas: ['x.y'] }],
    ['repetida', { ...base, permissoesExtra: ['dre.ver', 'dre.ver'] }],
    ['nas duas listas', { ...base, permissoesExtra: ['dre.ver'], permissoesNegadas: ['dre.ver'] }],
    ['campo extra', { ...base, status: 'ativo' }],
    ['nome com quebra de linha', { ...base, nome: 'A\nB' }],
    ['nome acima de 150', { ...base, nome: 'a'.repeat(151) }],
    ['e-mail acima de 254', { ...base, email: `${'a'.repeat(250)}@t.io` }],
    ['lista que não é array', { ...base, permissoesExtra: 'dre.ver' }],
  ])('%s → 400 validacao', (_caso, dados) => {
    expect(erroDe(validador, dados).codigo).toBe('validacao');
  });

  it('a colisão das duas listas aponta permissoesNegadas', () => {
    const erro = erroDe(validador, { ...base, permissoesExtra: ['dre.ver'], permissoesNegadas: ['dre.ver'] });
    expect(erro.detalhes).toMatchObject({ campos: [{ caminho: 'permissoesNegadas' }] });
  });
});

describe('AlterarMembroValidator', () => {
  const validador = new AlterarMembroValidator();

  it.each([
    [{ versao: 1, papel: 'leitura' }],
    [{ versao: 3, permissoesExtra: [] }],
    [{ versao: 1, permissoesNegadas: ['dre.ver'] }],
  ])('aceita %o', (dados) => {
    expect(validador.validar(dados)).toEqual(dados);
  });

  it.each([
    ['só versao', { versao: 1 }],
    ['sem versao', { papel: 'leitura' }],
    ['versao 0', { versao: 0, papel: 'leitura' }],
    ['versao texto', { versao: '1', papel: 'leitura' }],
    ['versao fracionária', { versao: 1.5, papel: 'leitura' }],
    ['campo extra', { versao: 1, papel: 'leitura', status: 'ativo' }],
    ['nas duas listas', { versao: 1, permissoesExtra: ['dre.ver'], permissoesNegadas: ['dre.ver'] }],
    ['papel nulo', { versao: 1, papel: null }],
  ])('%s → 400 validacao', (_caso, dados) => {
    expect(erroDe(validador, dados).codigo).toBe('validacao');
  });
});

describe('VersaoDoMembroValidator, IdDoMembroValidator e ListarEquipeValidator', () => {
  it('versão: só { versao } inteira ≥ 1', () => {
    const validador = new VersaoDoMembroValidator();
    expect(validador.validar({ versao: 2 })).toEqual({ versao: 2 });
    expect(erroDe(validador, {}).codigo).toBe('validacao');
    expect(erroDe(validador, { versao: 1, motivo: 'x' }).codigo).toBe('validacao');
  });

  it('id: UUID; outro formato ou parâmetro a mais → 400', () => {
    const validador = new IdDoMembroValidator();
    expect(validador.validar({ id: ID })).toEqual({ id: ID });
    expect(erroDe(validador, { id: 'abc' }).codigo).toBe('validacao');
    expect(erroDe(validador, { id: ID, outro: 'x' }).codigo).toBe('validacao');
  });

  it('listar: limite padrão 50, texto vira número, query desconhecida → 400', () => {
    const validador = new ListarEquipeValidator();
    expect(validador.validar({})).toEqual({ limite: 50 });
    expect(validador.validar({ limite: '10', cursor: 'abc' })).toEqual({ limite: 10, cursor: 'abc' });
    expect(erroDe(validador, { status: 'ativo' }).codigo).toBe('validacao');
    expect(erroDe(validador, { limite: '201' }).codigo).toBe('validacao');
    expect(erroDe(validador, { cursor: '' }).codigo).toBe('validacao');
  });
});

describe('permissoes-do-membro', () => {
  it('normalizarPermissoes: sem repetição e na ordem do catálogo', () => {
    expect(normalizarPermissoes(['dre.ver', 'organizacao.gerenciar', 'dre.ver'])).toEqual([
      'organizacao.gerenciar',
      'dre.ver',
    ]);
    expect(normalizarPermissoes([...PERMISSOES_DA_EMPRESA].reverse())).toEqual([...PERMISSOES_DA_EMPRESA]);
    expect(normalizarPermissoes([])).toEqual([]);
  });

  it('permissoesNasDuasListas: as comuns; lista ausente = vazia', () => {
    expect(
      permissoesNasDuasListas({
        permissoesExtra: ['dre.ver', 'fluxo.ver'],
        permissoesNegadas: ['fluxo.ver'],
      }),
    ).toEqual(['fluxo.ver']);
    expect(permissoesNasDuasListas({ permissoesExtra: ['dre.ver'] })).toEqual([]);
    expect(permissoesNasDuasListas({ permissoesNegadas: ['dre.ver'] })).toEqual([]);
    expect(permissoesNasDuasListas({})).toEqual([]);
  });
});
