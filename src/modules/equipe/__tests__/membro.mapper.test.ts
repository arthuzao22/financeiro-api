import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { MembroSchema } from '../openapi/equipe.respostas.js';
import { MembroMapper } from '../mappers/membro.mapper.js';
import type { DadosDoMembro, StatusDoMembro } from '../repositories/equipe.repository.js';

const mapper = new MembroMapper();
const ATOR = '019b0000-0000-7000-8000-00000000000a';
const OUTRO = '019b0000-0000-7000-8000-00000000000b';
/** Sem assinatura (D34): o que o mapper lê do ator (equipe.gerenciar) é do nucleo, sempre ativo. */
const ator = Ator.doVinculo(
  { usuarioId: ATOR, organizacaoId: '019b0000-0000-7000-8000-0000000000aa', papel: 'admin_empresa' },
  ModulosAtivos.semAssinatura(),
);

function dados(status: StatusDoMembro, usuarioId: string = OUTRO): DadosDoMembro {
  return {
    id: '019b0000-0000-7000-8000-000000000001',
    usuarioId,
    nome: 'Pessoa',
    email: 'pessoa@teste.local',
    papel: 'operador',
    status,
    permissoesExtra: ['dre.ver'],
    permissoesNegadas: ['titulos.editar'],
    versao: 4,
    criadoEm: new Date('2026-12-14T10:00:00.123Z'),
  };
}

describe('MembroMapper', () => {
  it('ativo: todos os campos do contrato, criadoEm em ISO e ações alterar/suspender', () => {
    const dto = mapper.paraDto(dados('ativo'), ator);
    expect(MembroSchema.strict().parse(dto)).toEqual(dto);
    expect(dto).toEqual({
      id: '019b0000-0000-7000-8000-000000000001',
      usuarioId: OUTRO,
      nome: 'Pessoa',
      email: 'pessoa@teste.local',
      papel: 'operador',
      status: 'ativo',
      permissoesExtra: ['dre.ver'],
      permissoesNegadas: ['titulos.editar'],
      versao: 4,
      criadoEm: '2026-12-14T10:00:00.123Z',
      acoesPermitidas: ['alterar', 'suspender'],
    });
  });

  it('convidado: usuarioId null (o UUIDv7 revelaria a idade da conta) e só alterar', () => {
    const dto = mapper.paraDto(dados('convidado'), ator);
    expect(dto.usuarioId).toBeNull();
    expect(dto.acoesPermitidas).toEqual(['alterar']);
  });

  it('suspenso: alterar e reativar', () => {
    expect(mapper.paraDto(dados('suspenso'), ator).acoesPermitidas).toEqual(['alterar', 'reativar']);
  });

  it.each(['ativo', 'suspenso', 'convidado'] as const)('o próprio vínculo (%s) não tem ações', (status) => {
    expect(mapper.paraDto(dados(status, ATOR), ator).acoesPermitidas).toEqual([]);
  });
});
