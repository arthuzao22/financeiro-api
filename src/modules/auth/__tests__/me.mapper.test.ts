import { describe, expect, it } from 'vitest';
import { PERMISSOES_POR_PAPEL } from '../../../domain/permissoes/catalogo.js';
import { MeMapper, type DadosDoMe } from '../mappers/me.mapper.js';
import type { Perfil } from '../repositories/usuarios.repository.js';
import type { VinculoDeEmpresa, VinculoDeGrupo } from '../repositories/vinculos.repository.js';

const USUARIO = '0193b8f0-0000-7000-8000-000000000001';
const EMPRESA_A = '0193b8f0-0000-7000-8000-0000000000a1';
const EMPRESA_B = '0193b8f0-0000-7000-8000-0000000000a2';
const GRUPO = '0193b8f0-0000-7000-8000-0000000000b1';
const OUTRO_GRUPO = '0193b8f0-0000-7000-8000-0000000000b2';

const perfil: Perfil = { id: USUARIO, nome: 'Ana', email: 'ana@teste.local', adminPlataforma: false };

const vinculoA: VinculoDeEmpresa = {
  organizacaoId: EMPRESA_A,
  nome: 'Empresa A',
  grupoId: GRUPO,
  papel: 'operador',
  permissoesExtra: ['baixas.registrar'],
  permissoesNegadas: ['titulos.editar'],
};

const vinculoB: VinculoDeEmpresa = {
  organizacaoId: EMPRESA_B,
  nome: 'Empresa B',
  grupoId: null,
  papel: 'leitura',
  permissoesExtra: [],
  permissoesNegadas: [],
};

const gestor: VinculoDeGrupo = {
  grupoId: GRUPO,
  nome: 'Grupo',
  papel: 'gestor_grupo',
  permissoesExtra: [],
  permissoesNegadas: ['grupo.intragrupo.operar'],
};

const dados = (parcial: Partial<DadosDoMe> = {}): DadosDoMe => ({
  perfil,
  vinculos: [vinculoA, vinculoB],
  grupos: [],
  organizacaoAtivaId: EMPRESA_A,
  ...parcial,
});

const mapper = new MeMapper();

describe('MeMapper (/auth/login, /auth/me, troca de organização)', () => {
  it('empresa ativa com papel + extras − negadas, módulos vazios até a S2.2', () => {
    const me = mapper.paraDto(dados());
    expect(me.organizacaoAtiva).toEqual({
      organizacaoId: EMPRESA_A,
      nome: 'Empresa A',
      papel: 'operador',
      grupoId: GRUPO,
      permissoes: ['cadastros.ver', 'titulos.ver', 'titulos.criar', 'baixas.registrar'],
      modulos: [],
    });
  });

  it('vínculos sem permissões (o painel só vê papel e nome); grupos sem extras e negadas', () => {
    const me = mapper.paraDto(dados({ grupos: [gestor] }));
    expect(me.vinculos).toEqual([
      { organizacaoId: EMPRESA_A, nome: 'Empresa A', papel: 'operador', grupoId: GRUPO },
      { organizacaoId: EMPRESA_B, nome: 'Empresa B', papel: 'leitura', grupoId: null },
    ]);
    expect(me.grupos).toEqual([{ grupoId: GRUPO, nome: 'Grupo', papel: 'gestor_grupo' }]);
  });

  it('RN-16: permissões do grupo só quando a empresa ativa é do grupo em que o usuário é gestor', () => {
    const doGrupo = mapper.paraDto(dados({ grupos: [gestor] }));
    expect(doGrupo.organizacaoAtiva?.permissoes).toContain('grupo.consolidado.ver');
    expect(doGrupo.organizacaoAtiva?.permissoes).not.toContain('grupo.intragrupo.operar');

    const deOutroGrupo = mapper.paraDto(dados({ grupos: [{ ...gestor, grupoId: OUTRO_GRUPO }] }));
    expect(deOutroGrupo.organizacaoAtiva?.permissoes).not.toContain('grupo.consolidado.ver');

    const avulsa = mapper.paraDto(dados({ grupos: [gestor], organizacaoAtivaId: EMPRESA_B }));
    expect(avulsa.organizacaoAtiva?.permissoes).toEqual([...PERMISSOES_POR_PAPEL.leitura]);
  });

  it('sem empresa ativa, ou ativa sem vínculo listado: organizacaoAtiva null', () => {
    expect(mapper.paraDto(dados({ organizacaoAtivaId: null })).organizacaoAtiva).toBeNull();
    const semVinculo = '0193b8f0-0000-7000-8000-0000000000ff';
    expect(mapper.paraDto(dados({ organizacaoAtivaId: semVinculo })).organizacaoAtiva).toBeNull();
    expect(mapper.paraDto(dados({ vinculos: [], organizacaoAtivaId: null }))).toEqual({
      usuario: perfil,
      organizacaoAtiva: null,
      vinculos: [],
      grupos: [],
    });
  });

  it('o usuário sai só com id, nome, email e adminPlataforma', () => {
    expect(Object.keys(mapper.paraDto(dados()).usuario).sort()).toEqual([
      'adminPlataforma',
      'email',
      'id',
      'nome',
    ]);
  });

  it('nenhum campo sensível no JSON (senha, hash, falhas, bloqueio, token)', () => {
    const json = JSON.stringify(mapper.paraDto(dados({ grupos: [gestor] })));
    for (const proibido of ['senha', 'Hash', 'hash', 'falhas', 'bloqueado', 'token']) {
      expect(json).not.toContain(proibido);
    }
  });

  // Defesa em profundidade: hoje o UsuariosRepository.obterPerfil faz `select` explícito, mas o
  // mapper repassa `dados.perfil` inteiro. Se um repository futuro mandar a linha toda, o
  // senha_hash sai na resposta. Marcado como falha conhecida (relatado ao backend-developer).
  it('perfil com campos a mais (ex.: senhaHash) não vaza: o mapper escolhe os campos', () => {
    const linhaInteira = { ...perfil, senhaHash: '$argon2id$v=19$...', falhasLogin: 3 };
    const json = JSON.stringify(mapper.paraDto(dados({ perfil: linhaInteira })));
    expect(json).not.toContain('senhaHash');
    expect(json).not.toContain('falhasLogin');
  });
});
