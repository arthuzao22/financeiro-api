// S2.3 · validadores e mapper de /plataforma/planos (docs/04 P08, D35).
import { describe, expect, it } from 'vitest';
import { ModulosDoPlano } from '../../../domain/planos/modulos-do-plano.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { PlanoMapper } from '../mappers/plano.mapper.js';
import { PlanoSchema } from '../openapi/plataforma-planos.respostas.js';
import { CriarPlanoValidator } from '../validators/criar-plano.validator.js';
import { EditarPlanoValidator } from '../validators/editar-plano.validator.js';
import { ListarPlanosValidator } from '../validators/listar-planos.validator.js';

const criar = new CriarPlanoValidator();
const editar = new EditarPlanoValidator();
const listar = new ListarPlanosValidator();

function erroDe(acao: () => unknown): ErroValidacao {
  try {
    acao();
  } catch (erro) {
    if (erro instanceof ErroValidacao) return erro;
    throw erro;
  }
  throw new Error('esperava ErroValidacao');
}

describe('CriarPlanoValidator', () => {
  const valido = { codigo: 'gestao', nome: 'Gestão', mensalidade: '399.90', modulos: ['dre', 'bancario'] };

  it('aceita e entrega a mensalidade como Dinheiro (centavos exatos)', () => {
    const entrada = criar.validar(valido);
    expect(entrada.mensalidade.centavos).toBe(39_990n);
    expect(entrada.modulos).toEqual(['dre', 'bancario']);
  });

  it('modulos ausente vira lista vazia', () => {
    expect(criar.validar({ codigo: 'essencial', nome: 'Essencial', mensalidade: '0.00' }).modulos).toEqual(
      [],
    );
  });

  it.each(['Gestao', '1plano', 'a', 'com-hifen', `a${'b'.repeat(40)}`])('recusa o código %s', (codigo) => {
    expect(erroDe(() => criar.validar({ ...valido, codigo })).codigo).toBe('validacao');
  });

  it.each(['nucleo', 'contas_a_pagar', 'assinaturas', 'inexistente'])(
    'recusa o módulo não contratável %s',
    (modulo) => {
      expect(erroDe(() => criar.validar({ ...valido, modulos: [modulo] })).codigo).toBe('validacao');
    },
  );

  it.each(['-1.00', '1.234', '10,00', 10])('recusa a mensalidade %s', (mensalidade) => {
    expect(erroDe(() => criar.validar({ ...valido, mensalidade })).codigo).toBe('validacao');
  });

  it('recusa campo desconhecido (ativo, versao)', () => {
    expect(erroDe(() => criar.validar({ ...valido, ativo: false })).codigo).toBe('validacao');
  });
});

describe('EditarPlanoValidator', () => {
  it('versao obrigatória; cada campo editável é opcional sozinho', () => {
    expect(editar.validar({ versao: 1, nome: 'X' })).toEqual({ versao: 1, nome: 'X' });
    expect(editar.validar({ versao: 1, ativo: false })).toEqual({ versao: 1, ativo: false });
    expect(erroDe(() => editar.validar({ nome: 'X' })).codigo).toBe('validacao');
  });

  it('sem campo editável é 400 validacao (só versao, ou versao + confirmarImpacto)', () => {
    expect(erroDe(() => editar.validar({ versao: 1 })).codigo).toBe('validacao');
    expect(erroDe(() => editar.validar({ versao: 1, confirmarImpacto: true })).codigo).toBe('validacao');
  });

  it('recusa codigo e campo extra', () => {
    expect(erroDe(() => editar.validar({ versao: 1, codigo: 'outro' })).codigo).toBe('validacao');
    expect(erroDe(() => editar.validar({ versao: 1, extra: true })).codigo).toBe('validacao');
  });

  it('aceita módulos, ativo e confirmarImpacto', () => {
    const entrada = editar.validar({ versao: 2, modulos: [], ativo: false, confirmarImpacto: true });
    expect(entrada).toMatchObject({ versao: 2, modulos: [], ativo: false, confirmarImpacto: true });
  });
});

describe('ListarPlanosValidator', () => {
  it('ativo=true|false vira booleano; ausente fica sem filtro', () => {
    expect(listar.validar({ ativo: 'true' })).toEqual({ ativo: true });
    expect(listar.validar({ ativo: 'false' })).toEqual({ ativo: false });
    expect(listar.validar({}).ativo).toBeUndefined();
  });

  it('recusa outro valor e outro filtro', () => {
    expect(erroDe(() => listar.validar({ ativo: 'sim' })).codigo).toBe('validacao');
    expect(erroDe(() => listar.validar({ limite: '10' })).codigo).toBe('validacao');
  });
});

describe('PlanoMapper', () => {
  it('mensalidade em string decimal, módulos na ordem do catálogo, datas ISO; bate com o contrato', () => {
    const quando = new Date('2026-12-14T12:00:00.000Z');
    const dto = new PlanoMapper().paraDto({
      id: '0190a000-0000-7000-8000-000000000001',
      codigo: 'gestao',
      nome: 'Gestão',
      mensalidade: Dinheiro.deCentavos(39_990n),
      ativo: true,
      modulos: ModulosDoPlano.de(['fiscal', 'bancario']),
      versao: 3,
      criadoEm: quando,
      atualizadoEm: quando,
    });
    expect(dto).toMatchObject({
      mensalidade: '399.90',
      modulos: ['bancario', 'fiscal'],
      criadoEm: quando.toISOString(),
    });
    expect(PlanoSchema.strict().parse(dto)).toEqual(dto);
  });
});
