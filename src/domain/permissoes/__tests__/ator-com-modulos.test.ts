import { describe, expect, it } from 'vitest';
import { Ator, type DadosAtor } from '../ator.js';
import { PERMISSOES_POR_PAPEL } from '../catalogo.js';
import { ModulosAtivos } from '../modulos-ativos.js';
import { MODULOS } from '../modulos.js';

const USUARIO = '0193b8f0-0000-7000-8000-000000000001';
const EMPRESA = '0193b8f0-0000-7000-8000-0000000000a1';
const GRUPO = '0193b8f0-0000-7000-8000-0000000000b1';

const SEM_ASSINATURA = ModulosAtivos.semAssinatura();
const TODOS = ModulosAtivos.daAssinatura([...MODULOS]);

const vinculo = (dados: Partial<DadosAtor> = {}): DadosAtor => ({
  usuarioId: USUARIO,
  organizacaoId: EMPRESA,
  papel: 'financeiro',
  ...dados,
});

describe('Ator: permissões efetivas ∩ módulos ativos (S2.2, docs/02 §6)', () => {
  it('D34: sem assinatura, o financeiro perde o que é de módulo por plano', () => {
    const ator = Ator.doVinculo(vinculo(), SEM_ASSINATURA);
    expect(ator.pode('titulos.criar')).toBe(true);
    expect(ator.pode('cadastros.gerenciar')).toBe(true);
    expect(ator.pode('relatorios.exportar')).toBe(true);
    expect(ator.pode('bancario.movimentar')).toBe(false);
    expect(ator.pode('fluxo.ver')).toBe(false);
    expect(ator.pode('fiscal.registrar')).toBe(false);
    expect(ator.pode('cobrancas.emitir')).toBe(false);
    expect(ator.listarPermissoes()).toEqual([
      'cadastros.gerenciar',
      'cadastros.ver',
      'titulos.ver',
      'titulos.criar',
      'titulos.editar',
      'titulos.cancelar',
      'titulos.confirmar_duplicidade',
      'baixas.registrar',
      'baixas.estornar',
      'recorrencias.gerenciar',
      'relatorios.ver',
      'relatorios.exportar',
    ]);
  });

  it('RN-23: módulo do plano devolve as permissões dele', () => {
    const ator = Ator.doVinculo(vinculo(), ModulosAtivos.daAssinatura(['bancario', 'dre']));
    expect(ator.pode('bancario.movimentar')).toBe(true);
    expect(ator.pode('conciliacao.operar')).toBe(true);
    expect(ator.pode('dre.ver')).toBe(true);
    expect(ator.pode('dashboard.ver')).toBe(true);
    expect(ator.pode('fluxo.ver')).toBe(false);
  });

  it('com todos os módulos, as permissões são as do papel', () => {
    expect(Ator.doVinculo(vinculo(), TODOS).listarPermissoes()).toEqual([...PERMISSOES_POR_PAPEL.financeiro]);
  });

  it('extra de módulo desligado não concede (a interseção vem depois de extras e negadas)', () => {
    const dados = vinculo({
      papel: 'operador',
      permissoesExtra: ['bancario.movimentar', 'baixas.registrar'],
    });
    const ator = Ator.doVinculo(dados, SEM_ASSINATURA);
    expect(ator.pode('bancario.movimentar')).toBe(false);
    expect(ator.pode('baixas.registrar')).toBe(true);
  });

  it('negada continua negada com o módulo ativo', () => {
    const ator = Ator.doVinculo(vinculo({ permissoesNegadas: ['bancario.movimentar'] }), TODOS);
    expect(ator.pode('bancario.movimentar')).toBe(false);
  });

  it('D34: podePeloVinculo ignora o filtro de módulos (teto de concessão), mas respeita a negada', () => {
    const dados = vinculo({ permissoesExtra: ['auditoria.ver'], permissoesNegadas: ['fiscal.registrar'] });
    const ator = Ator.doVinculo(dados, SEM_ASSINATURA);
    expect(ator.pode('dre.ver')).toBe(false);
    expect(ator.podePeloVinculo('dre.ver')).toBe(true);
    expect(ator.podePeloVinculo('auditoria.ver')).toBe(true);
    expect(ator.podePeloVinculo('fiscal.registrar')).toBe(false);
    expect(ator.podePeloVinculo('equipe.gerenciar')).toBe(false);
  });

  it('permissões de grupo só com o módulo grupos ativo; o grupoId continua preenchido', () => {
    const dados = vinculo({ grupo: { grupoId: GRUPO, papel: 'gestor_grupo' } });
    const semGrupos = Ator.doVinculo(dados, SEM_ASSINATURA);
    expect(semGrupos.pode('grupo.consolidado.ver')).toBe(false);
    expect(semGrupos.podePeloVinculo('grupo.consolidado.ver')).toBe(true);
    expect(semGrupos.grupoId).toBe(GRUPO);
    const comGrupos = Ator.doVinculo(dados, ModulosAtivos.daAssinatura(['grupos']));
    expect(comGrupos.pode('grupo.consolidado.ver')).toBe(true);
    expect(comGrupos.pode('grupo.intragrupo.operar')).toBe(true);
  });

  it('temModulo e listarModulos refletem os módulos ativos', () => {
    const ator = Ator.doVinculo(vinculo(), ModulosAtivos.daAssinatura(['fiscal']));
    expect(ator.temModulo('fiscal')).toBe(true);
    expect(ator.temModulo('bancario')).toBe(false);
    expect(ator.listarModulos()).toEqual([
      'nucleo',
      'contas_a_pagar',
      'contas_a_receber',
      'relatorios',
      'auditoria',
      'fiscal',
    ]);
  });

  it('ator de sistema: nenhuma permissão (nem pelo vínculo) e só os sempre ativos', () => {
    const sistema = Ator.sistema(EMPRESA);
    expect(sistema.listarPermissoes()).toEqual([]);
    expect(sistema.podePeloVinculo('titulos.ver')).toBe(false);
    expect(sistema.listarModulos()).toEqual(SEM_ASSINATURA.listar());
  });
});
