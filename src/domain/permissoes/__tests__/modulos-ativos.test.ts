import { describe, expect, it } from 'vitest';
import { PERMISSOES } from '../catalogo.js';
import { ModulosAtivos } from '../modulos-ativos.js';
import { MODULOS, MODULOS_SEMPRE_ATIVOS } from '../modulos.js';

const SEMPRE = [...MODULOS_SEMPRE_ATIVOS];

describe('ModulosAtivos (docs/01 §4)', () => {
  it('D34: sem assinatura vigente, só os sempre ativos', () => {
    expect(ModulosAtivos.semAssinatura().listar()).toEqual(SEMPRE);
    expect(ModulosAtivos.daAssinatura([]).listar()).toEqual(SEMPRE);
  });

  it('RN-23: sempre ativos + os da assinatura (plano + extras), na ordem do catálogo', () => {
    const ativos = ModulosAtivos.daAssinatura(['fiscal', 'bancario', 'dre']);
    expect(ativos.listar()).toEqual([
      'nucleo',
      'contas_a_pagar',
      'contas_a_receber',
      'bancario',
      'dre',
      'relatorios',
      'auditoria',
      'fiscal',
    ]);
  });

  it('repetido (sempre ativo no plano, extra igual ao plano) entra uma vez', () => {
    expect(ModulosAtivos.daAssinatura(['nucleo', 'bancario', 'bancario']).listar()).toEqual([
      'nucleo',
      'contas_a_pagar',
      'contas_a_receber',
      'bancario',
      'relatorios',
      'auditoria',
    ]);
  });

  it('assinaturas (só da plataforma) nunca fica ativo numa empresa', () => {
    const ativos = ModulosAtivos.daAssinatura(['assinaturas', 'cobranca']);
    expect(ativos.tem('assinaturas')).toBe(false);
    expect(ativos.tem('cobranca')).toBe(true);
    expect(ModulosAtivos.daAssinatura([...MODULOS]).tem('assinaturas')).toBe(false);
  });

  it('código fora do catálogo é descartado (falha fechada)', () => {
    expect(ModulosAtivos.daAssinatura(['inexistente', 'BANCARIO', '']).listar()).toEqual(SEMPRE);
  });

  it('a assinatura com todos os módulos ativa todos os de empresa', () => {
    const todos = ModulosAtivos.daAssinatura([...MODULOS]);
    expect(todos.listar()).toEqual(MODULOS.filter((modulo) => modulo !== 'assinaturas'));
  });

  it('tem() responde por módulo', () => {
    const ativos = ModulosAtivos.daAssinatura(['grupos']);
    expect(ativos.tem('grupos')).toBe(true);
    expect(ativos.tem('nucleo')).toBe(true);
    expect(ativos.tem('bancario')).toBe(false);
  });

  it('permite(): a permissão vale se algum módulo dela estiver ativo', () => {
    const sem = ModulosAtivos.semAssinatura();
    expect(sem.permite('titulos.ver')).toBe(true);
    expect(sem.permite('organizacao.gerenciar')).toBe(true);
    expect(sem.permite('relatorios.exportar')).toBe(true);
    expect(sem.permite('auditoria.ver')).toBe(true);
    expect(sem.permite('bancario.movimentar')).toBe(false);
    expect(sem.permite('dashboard.ver')).toBe(false);
    expect(sem.permite('grupo.consolidado.ver')).toBe(false);
    expect(ModulosAtivos.daAssinatura(['dre']).permite('dashboard.ver')).toBe(true);
    expect(ModulosAtivos.daAssinatura(['fluxo_de_caixa']).permite('dashboard.ver')).toBe(true);
    expect(ModulosAtivos.daAssinatura(['fluxo_de_caixa']).permite('dre.ver')).toBe(false);
  });

  it('com todos os módulos, todas as permissões do catálogo valem', () => {
    const todos = ModulosAtivos.daAssinatura([...MODULOS]);
    expect(PERMISSOES.filter((permissao) => !todos.permite(permissao))).toEqual([]);
  });

  it('listar() devolve cópia: alterar o resultado não muda o conjunto', () => {
    const ativos = ModulosAtivos.semAssinatura();
    ativos.listar().push('bancario');
    expect(ativos.tem('bancario')).toBe(false);
  });
});
