// S2.9 · peças sem banco da trilha de auditoria: DTO (nomes em lote, nulos) e filtros da consulta.
import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { RegistroDeAuditoriaMapper } from '../mappers/registro-de-auditoria.mapper.js';
import type { RegistroGravado } from '../repositories/auditoria.repository.js';
import { ListarAuditoriaValidator } from '../validators/listar-auditoria.validator.js';

const USUARIO = '0193b3a0-0000-7000-8000-000000000001';
const EMPRESA = '0193b3a0-0000-7000-8000-000000000002';
const ENTIDADE = '0193b3a0-0000-7000-8000-000000000003';

const registro = (campos: Partial<RegistroGravado> = {}): RegistroGravado => ({
  id: 7n,
  organizacaoId: EMPRESA,
  usuarioId: USUARIO,
  acao: 'equipe.convidar',
  entidadeTipo: 'organizacao_usuario',
  entidadeId: ENTIDADE,
  antes: null,
  depois: { papel: 'financeiro', senha: '***' },
  acessoExcepcional: false,
  ip: '10.0.0.1',
  requestId: 'req-1',
  criadoEm: new Date('2026-12-16T12:00:00.000Z'),
  ...campos,
});

const envolvidos = {
  usuarios: new Map([[USUARIO, { id: USUARIO, nome: 'Ana', email: 'ana@teste.local' }]]),
  organizacoes: new Map([[EMPRESA, { id: EMPRESA, nome: 'Zanart' }]]),
};

describe('RegistroDeAuditoriaMapper', () => {
  const mapper = new RegistroDeAuditoriaMapper();

  it('id em texto, data ISO, nomes resolvidos e antes/depois como gravados (sem userAgent)', () => {
    expect(mapper.paraDto(registro(), envolvidos)).toEqual({
      id: '7',
      organizacao: { id: EMPRESA, nome: 'Zanart' },
      usuario: { id: USUARIO, nome: 'Ana', email: 'ana@teste.local' },
      acao: 'equipe.convidar',
      entidadeTipo: 'organizacao_usuario',
      entidadeId: ENTIDADE,
      antes: null,
      depois: { papel: 'financeiro', senha: '***' },
      acessoExcepcional: false,
      ip: '10.0.0.1',
      requestId: 'req-1',
      criadoEm: '2026-12-16T12:00:00.000Z',
    });
  });

  it('sem empresa e sem usuário (ação de sistema) ficam nulos', () => {
    const dto = mapper.paraDto(registro({ organizacaoId: null, usuarioId: null }), envolvidos);
    expect(dto.organizacao).toBeNull();
    expect(dto.usuario).toBeNull();
  });

  it('id que não está nos envolvidos fica nulo', () => {
    const outro = '0193b3a0-0000-7000-8000-0000000000ff';
    const dto = mapper.paraDto(registro({ organizacaoId: outro, usuarioId: outro }), envolvidos);
    expect(dto.organizacao).toBeNull();
    expect(dto.usuario).toBeNull();
  });
});

describe('ListarAuditoriaValidator', () => {
  const validador = new ListarAuditoriaValidator();

  it('sem nada: limite padrão 50 e nenhum filtro', () => {
    expect(validador.validar({})).toEqual({ limite: 50 });
  });

  it('converte acessoExcepcional, datas e limite', () => {
    const entrada = validador.validar({
      acessoExcepcional: 'true',
      de: '2026-12-01T00:00:00Z',
      ate: '2026-12-16T23:59:59-03:00',
      limite: '200',
      cursor: '123',
      organizacaoId: EMPRESA,
      usuarioId: USUARIO,
      acao: 'equipe.convidar',
      entidadeTipo: 'organizacao_usuario',
      entidadeId: ENTIDADE,
    });
    expect(entrada).toMatchObject({ acessoExcepcional: true, limite: 200, cursor: '123' });
    expect(entrada.de).toEqual(new Date('2026-12-01T00:00:00Z'));
    expect(entrada.ate).toEqual(new Date('2026-12-17T02:59:59Z'));
    expect(validador.validar({ acessoExcepcional: 'false' }).acessoExcepcional).toBe(false);
  });

  it.each([
    ['campo desconhecido', { userAgent: 'x' }],
    ['limite 0', { limite: '0' }],
    ['limite acima de 200', { limite: '201' }],
    ['cursor que não é id', { cursor: 'abc' }],
    ['cursor zero', { cursor: '0' }],
    ['cursor maior que o int8', { cursor: '1234567890123456789' }],
    ['uuid inválido', { organizacaoId: 'x' }],
    ['acessoExcepcional fora de true/false', { acessoExcepcional: '1' }],
    ['data sem hora', { de: '2026-12-01' }],
    ['de depois de ate', { de: '2026-12-02T00:00:00Z', ate: '2026-12-01T00:00:00Z' }],
    ['ação vazia', { acao: '' }],
  ])('recusa %s com 400 validacao', (_nome, consulta) => {
    expect(() => validador.validar(consulta)).toThrow(ErroValidacao);
  });
});
