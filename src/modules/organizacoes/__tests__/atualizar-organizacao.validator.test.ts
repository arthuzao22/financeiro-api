import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import {
  AtualizarOrganizacaoValidator,
  CAMPOS_EDITAVEIS,
} from '../validators/atualizar-organizacao.validator.js';

const validador = new AtualizarOrganizacaoValidator();

function erroDe(corpo: unknown): ErroValidacao {
  try {
    validador.validar(corpo);
  } catch (erro) {
    if (erro instanceof ErroValidacao) return erro;
    throw erro;
  }
  throw new Error('era esperado ErroValidacao');
}

describe('AtualizarOrganizacaoValidator', () => {
  it('os 12 campos editáveis (nada de documento, status, grupo, origem ou aprovação)', () => {
    expect([...CAMPOS_EDITAVEIS].sort()).toEqual(
      [
        'razaoSocial',
        'nomeFantasia',
        'fuso',
        'email',
        'telefone',
        'cep',
        'logradouro',
        'numero',
        'complemento',
        'bairro',
        'cidade',
        'uf',
      ].sort(),
    );
  });

  it('aceita um campo só e devolve só ele', () => {
    expect(validador.validar({ cidade: 'Santos' })).toEqual({ cidade: 'Santos' });
  });

  it('normaliza todos os campos de uma vez', () => {
    expect(
      validador.validar({
        razaoSocial: ' Loja Ltda ',
        nomeFantasia: 'Loja',
        fuso: 'America/Manaus',
        email: ' Contato@Loja.com ',
        telefone: '(92) 3333-4444',
        cep: '69005-010',
        logradouro: 'Av. Eduardo Ribeiro',
        numero: '520',
        complemento: 'Sala 3',
        bairro: 'Centro',
        cidade: 'Manaus',
        uf: 'am',
      }),
    ).toEqual({
      razaoSocial: 'Loja Ltda',
      nomeFantasia: 'Loja',
      fuso: 'America/Manaus',
      email: 'contato@loja.com',
      telefone: '(92) 3333-4444',
      cep: '69005010',
      logradouro: 'Av. Eduardo Ribeiro',
      numero: '520',
      complemento: 'Sala 3',
      bairro: 'Centro',
      cidade: 'Manaus',
      uf: 'AM',
    });
  });

  it.each(['email', 'telefone', 'cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf'])(
    'null limpa o opcional %s',
    (campo) => {
      expect(validador.validar({ [campo]: null })).toEqual({ [campo]: null });
    },
  );

  it.each(['razaoSocial', 'nomeFantasia', 'fuso'])('null em %s (obrigatório) → validacao', (campo) => {
    expect(erroDe({ [campo]: null }).codigo).toBe('validacao');
  });

  it.each([
    ['corpo vazio', {}],
    ['documento', { documento: '11222333000181' }],
    ['status', { status: 'ativa' }],
    ['grupoId', { grupoId: null }],
    ['origemCadastro', { origemCadastro: 'plataforma' }],
    ['aprovadoPor', { aprovadoPor: null }],
    ['aprovadoEm', { aprovadoEm: null }],
    ['versao', { versao: 1 }],
    ['id', { id: 'x' }],
    ['desconhecido com válido', { cidade: 'Santos', apelido: 'x' }],
    ['não é objeto', 'texto'],
    ['nulo', null],
    ['lista', [{ cidade: 'Santos' }]],
  ])('%s → validacao', (...[, corpo]) => {
    expect(erroDe(corpo).codigo).toBe('validacao');
  });

  it('corpo vazio explica que falta um campo', () => {
    expect(erroDe({}).detalhes).toEqual({
      campos: [{ caminho: '', mensagem: 'Envie ao menos um campo para alterar' }],
    });
  });

  it('campo protegido aparece nos detalhes', () => {
    expect(JSON.stringify(erroDe({ status: 'ativa' }).detalhes)).toContain('status');
  });

  it.each([
    ['razaoSocial', 150],
    ['nomeFantasia', 150],
    ['logradouro', 150],
    ['numero', 20],
    ['complemento', 100],
    ['bairro', 100],
    ['cidade', 100],
  ])('%s: aceita %i caracteres e recusa um a mais', (campo, teto) => {
    expect(validador.validar({ [campo]: 'a'.repeat(teto) })).toEqual({ [campo]: 'a'.repeat(teto) });
    expect(erroDe({ [campo]: 'a'.repeat(teto + 1) }).codigo).toBe('validacao');
  });

  it('e-mail acima de 254 caracteres → validacao', () => {
    expect(erroDe({ email: `${'a'.repeat(250)}@x.com` }).codigo).toBe('validacao');
  });

  it('o schema do contrato exige ao menos uma propriedade', () => {
    expect(validador.paraOpenApi().meta()).toMatchObject({ minProperties: 1 });
  });
});
