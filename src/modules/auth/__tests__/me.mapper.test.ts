import { describe, expect, it } from 'vitest';
import { PERMISSOES_POR_PAPEL } from '../../../domain/permissoes/catalogo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { MODULOS, MODULOS_SEMPRE_ATIVOS } from '../../../domain/permissoes/modulos.js';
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

/** Todos os módulos ativos: os testes de papel/extras/negadas não dependem do plano. */
const TODOS = ModulosAtivos.daAssinatura([...MODULOS]);
/** Todos menos `assinaturas` (só da plataforma, nunca ativo numa empresa). */
const TODOS_DA_EMPRESA = MODULOS.filter((modulo) => modulo !== 'assinaturas');

const dados = (parcial: Partial<DadosDoMe> = {}): DadosDoMe => ({
  perfil,
  vinculos: [vinculoA, vinculoB],
  grupos: [],
  cadastros: [],
  organizacaoAtivaId: EMPRESA_A,
  modulos: TODOS,
  ...parcial,
});

const mapper = new MeMapper();

describe('MeMapper (/auth/login, /auth/me, troca de organização)', () => {
  it('empresa ativa com papel + extras − negadas e os módulos ativos, na ordem do catálogo', () => {
    const me = mapper.paraDto(dados());
    expect(me.organizacaoAtiva).toEqual({
      organizacaoId: EMPRESA_A,
      nome: 'Empresa A',
      papel: 'operador',
      grupoId: GRUPO,
      permissoes: ['cadastros.ver', 'titulos.ver', 'titulos.criar', 'baixas.registrar'],
      modulos: TODOS_DA_EMPRESA,
    });
  });

  it('D34: sem assinatura vigente, só os sempre ativos e as permissões deles', () => {
    const financeiro = {
      ...vinculoA,
      papel: 'financeiro',
      permissoesExtra: [],
      permissoesNegadas: [],
    } as const;
    const me = mapper.paraDto(
      dados({ vinculos: [financeiro], grupos: [gestor], modulos: ModulosAtivos.semAssinatura() }),
    );
    expect(me.organizacaoAtiva?.modulos).toEqual([...MODULOS_SEMPRE_ATIVOS]);
    expect(me.organizacaoAtiva?.permissoes).toContain('baixas.registrar');
    expect(me.organizacaoAtiva?.permissoes).not.toContain('bancario.movimentar');
    expect(me.organizacaoAtiva?.permissoes).not.toContain('dashboard.ver');
    expect(me.organizacaoAtiva?.permissoes).not.toContain('grupo.consolidado.ver');
  });

  it('D34: dashboard.ver vale com fluxo_de_caixa OU dre', () => {
    const financeiro = {
      ...vinculoA,
      papel: 'financeiro',
      permissoesExtra: [],
      permissoesNegadas: [],
    } as const;
    const com = (modulo: 'fluxo_de_caixa' | 'dre'): readonly string[] =>
      mapper.paraDto(dados({ vinculos: [financeiro], modulos: ModulosAtivos.daAssinatura([modulo]) }))
        .organizacaoAtiva?.permissoes ?? [];
    expect(com('fluxo_de_caixa')).toEqual(expect.arrayContaining(['dashboard.ver', 'fluxo.ver']));
    expect(com('fluxo_de_caixa')).not.toContain('dre.ver');
    expect(com('dre')).toEqual(expect.arrayContaining(['dashboard.ver', 'dre.ver']));
    expect(com('dre')).not.toContain('fluxo.ver');
  });

  it('extra de módulo desligado não aparece nas permissões (o filtro vem depois das extras)', () => {
    const comExtra = { ...vinculoA, permissoesExtra: ['dre.ver'] } as const;
    const me = mapper.paraDto(dados({ vinculos: [comExtra], modulos: ModulosAtivos.semAssinatura() }));
    expect(me.organizacaoAtiva?.permissoes).not.toContain('dre.ver');
  });

  it('assinaturas nunca aparece nos módulos de uma empresa, nem pedido no plano', () => {
    const me = mapper.paraDto(dados({ modulos: ModulosAtivos.daAssinatura(['assinaturas', 'fiscal']) }));
    expect(me.organizacaoAtiva?.modulos).not.toContain('assinaturas');
    expect(me.organizacaoAtiva?.modulos).toContain('fiscal');
  });

  it('sem os módulos da empresa ativa (null): organizacaoAtiva null (falha fechada)', () => {
    expect(mapper.paraDto(dados({ modulos: null })).organizacaoAtiva).toBeNull();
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
      cadastrosEmAnalise: [],
    });
  });

  it('S2.5: cadastrosEmAnalise sai com id, nome fantasia e status dos autocadastros', () => {
    const cadastros = [{ organizacaoId: EMPRESA_B, nomeFantasia: 'Padaria', status: 'pendente' } as const];
    expect(mapper.paraDto(dados({ cadastros })).cadastrosEmAnalise).toEqual(cadastros);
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
