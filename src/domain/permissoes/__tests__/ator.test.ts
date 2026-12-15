import { describe, expect, it } from 'vitest';
import { Ator, type DadosAtor } from '../ator.js';
import { PAPEIS, PERMISSOES, type Permissao, type PermissaoDaEmpresa } from '../catalogo.js';
import { ModulosAtivos } from '../modulos-ativos.js';
import { MODULOS } from '../modulos.js';
import { lerTabelaDoDocumento } from './tabela-do-documento.js';

const USUARIO = '00000000-0000-4000-8000-000000000001';
const EMPRESA = '00000000-0000-4000-8000-0000000000a1';
const GRUPO = '00000000-0000-4000-8000-0000000000b1';

/**
 * Todos os módulos ativos: estes testes provam só o cálculo do vínculo (papel + extras − negadas).
 * O filtro pelos módulos do plano (S2.2) está em `ator-com-modulos.test.ts`.
 */
const TODOS_OS_MODULOS = ModulosAtivos.daAssinatura([...MODULOS]);

const ator = (dados: Partial<DadosAtor> = {}): Ator =>
  Ator.doVinculo(
    { usuarioId: USUARIO, organizacaoId: EMPRESA, papel: 'operador', ...dados },
    TODOS_OS_MODULOS,
  );

/**
 * Simula um vínculo lido de fonte sem tipo (JSON, linha do banco): a guarda é frouxa de propósito,
 * para que texto de outro escopo chegue ao Ator e a filtragem em tempo de execução seja provada.
 */
const pareceDadosAtor = (valor: unknown): valor is DadosAtor => typeof valor === 'object' && valor !== null;

function semChecagemDeTipo(json: string): DadosAtor {
  const valor: unknown = JSON.parse(json);
  if (!pareceDadosAtor(valor)) throw new Error('JSON do teste não é objeto');
  return valor;
}

const naOrdemDoCatalogo = (lista: readonly string[]): string[] =>
  PERMISSOES.filter((permissao) => lista.includes(permissao));

describe('Ator.doVinculo: papel (docs/02 §6.1)', () => {
  const tabela = lerTabelaDoDocumento();

  it.each(PAPEIS)('papel %s lista exatamente a coluna do §6.1, na ordem do catálogo', (papel) => {
    const efetivas = ator({ papel }).listarPermissoes();
    expect(efetivas).toEqual(naOrdemDoCatalogo(tabela.porPapel.get(papel) ?? []));
  });

  it.each(PAPEIS)('papel %s: pode() bate com listarPermissoes() em todo o catálogo', (papel) => {
    const alvo = ator({ papel });
    const efetivas = new Set<Permissao>(alvo.listarPermissoes());
    for (const permissao of PERMISSOES) expect(alvo.pode(permissao), permissao).toBe(efetivas.has(permissao));
  });

  it('guarda usuário, empresa e papel; sem vínculo de grupo, grupoId é null e nada de grupo', () => {
    const alvo = ator({ papel: 'financeiro' });
    expect(alvo.usuarioId).toBe(USUARIO);
    expect(alvo.organizacaoId).toBe(EMPRESA);
    expect(alvo.papel).toBe('financeiro');
    expect(alvo.grupoId).toBeNull();
    expect(alvo.ehSistema()).toBe(false);
    expect(alvo.pode('grupo.consolidado.ver')).toBe(false);
    expect(alvo.pode('grupo.intragrupo.operar')).toBe(false);
  });

  it('admin_empresa não recebe permissão de grupo só pelo papel de empresa', () => {
    const alvo = ator({ papel: 'admin_empresa' });
    expect(alvo.pode('organizacao.gerenciar')).toBe(true);
    expect(alvo.pode('grupo.consolidado.ver')).toBe(false);
  });
});

describe('Ator.doVinculo: extras e negadas', () => {
  it('extra concede o que o papel não tem', () => {
    const alvo = ator({ papel: 'operador', permissoesExtra: ['baixas.registrar'] });
    expect(alvo.pode('baixas.registrar')).toBe(true);
    expect(alvo.listarPermissoes()).toEqual(
      naOrdemDoCatalogo([
        'cadastros.ver',
        'titulos.ver',
        'titulos.criar',
        'titulos.editar',
        'baixas.registrar',
      ]),
    );
  });

  it('negada retira o que o papel tem', () => {
    const alvo = ator({ papel: 'financeiro', permissoesNegadas: ['baixas.estornar'] });
    expect(alvo.pode('baixas.estornar')).toBe(false);
    expect(alvo.pode('baixas.registrar')).toBe(true);
  });

  it('negada vence extra (mesma permissão nas duas listas)', () => {
    const alvo = ator({
      papel: 'operador',
      permissoesExtra: ['titulos.aprovar'],
      permissoesNegadas: ['titulos.aprovar'],
    });
    expect(alvo.pode('titulos.aprovar')).toBe(false);
  });

  it('negar o que o papel não tem não tem efeito', () => {
    const base = ator({ papel: 'leitura' }).listarPermissoes();
    const alvo = ator({ papel: 'leitura', permissoesNegadas: ['baixas.registrar', 'organizacao.gerenciar'] });
    expect(alvo.listarPermissoes()).toEqual(base);
  });

  it('extra que o papel já tem, ou repetida, não gera repetição', () => {
    const alvo = ator({
      papel: 'operador',
      permissoesExtra: ['titulos.ver', 'titulos.ver', 'dre.ver', 'dre.ver'],
    });
    const lista = alvo.listarPermissoes();
    expect(new Set(lista).size).toBe(lista.length);
    expect(lista).toEqual(
      naOrdemDoCatalogo(['cadastros.ver', 'titulos.ver', 'titulos.criar', 'titulos.editar', 'dre.ver']),
    );
  });

  it('listas vazias equivalem a não informar', () => {
    expect(
      ator({ papel: 'aprovador', permissoesExtra: [], permissoesNegadas: [] }).listarPermissoes(),
    ).toEqual(ator({ papel: 'aprovador' }).listarPermissoes());
  });

  it('negar tudo o que o papel tem deixa o ator sem permissão', () => {
    const negadas: PermissaoDaEmpresa[] = ['cadastros.ver', 'titulos.ver', 'titulos.criar', 'titulos.editar'];
    expect(ator({ papel: 'operador', permissoesNegadas: negadas }).listarPermissoes()).toEqual([]);
  });
});

describe('Ator.doVinculo: vínculo de grupo', () => {
  it('gestor_grupo com vínculo recebe as permissões de grupo e guarda o grupoId', () => {
    const alvo = ator({ papel: 'leitura', grupo: { grupoId: GRUPO, papel: 'gestor_grupo' } });
    expect(alvo.grupoId).toBe(GRUPO);
    expect(alvo.pode('grupo.consolidado.ver')).toBe(true);
    expect(alvo.pode('grupo.intragrupo.operar')).toBe(true);
    expect(alvo.listarPermissoes().slice(-2)).toEqual(['grupo.consolidado.ver', 'grupo.intragrupo.operar']);
  });

  it('RN-16: sem vínculo de grupo, nenhuma permissão de grupo, qualquer que seja o papel', () => {
    for (const papel of PAPEIS) {
      const alvo = ator({ papel });
      expect(alvo.pode('grupo.consolidado.ver'), papel).toBe(false);
      expect(alvo.pode('grupo.intragrupo.operar'), papel).toBe(false);
    }
  });

  it('negada de grupo retira só a permissão de grupo negada', () => {
    const alvo = ator({
      papel: 'financeiro',
      grupo: { grupoId: GRUPO, papel: 'gestor_grupo', permissoesNegadas: ['grupo.intragrupo.operar'] },
    });
    expect(alvo.pode('grupo.consolidado.ver')).toBe(true);
    expect(alvo.pode('grupo.intragrupo.operar')).toBe(false);
    expect(alvo.pode('bancario.movimentar')).toBe(true);
  });

  it('negada de grupo vence extra de grupo', () => {
    const alvo = ator({
      grupo: {
        grupoId: GRUPO,
        papel: 'gestor_grupo',
        permissoesExtra: ['grupo.consolidado.ver'],
        permissoesNegadas: ['grupo.consolidado.ver'],
      },
    });
    expect(alvo.pode('grupo.consolidado.ver')).toBe(false);
  });

  it('o vínculo de grupo não concede nem retira permissão de empresa', () => {
    const semGrupo = ator({ papel: 'operador' }).listarPermissoes();
    const comGrupo = ator({ papel: 'operador', grupo: { grupoId: GRUPO, papel: 'gestor_grupo' } });
    expect(comGrupo.listarPermissoes().filter((p) => !p.startsWith('grupo.'))).toEqual(semGrupo);
    expect(comGrupo.pode('bancario.movimentar')).toBe(false);
  });
});

describe('Ator.doVinculo: escopo conferido em tempo de execução', () => {
  it('permissão de grupo forçada nas extras da empresa (sem checagem de tipo) é descartada', () => {
    const dados = semChecagemDeTipo(
      JSON.stringify({
        usuarioId: USUARIO,
        organizacaoId: EMPRESA,
        papel: 'operador',
        permissoesExtra: ['grupo.consolidado.ver', 'grupo.intragrupo.operar', 'texto.desconhecido'],
      }),
    );
    const alvo = Ator.doVinculo(dados, TODOS_OS_MODULOS);
    expect(alvo.pode('grupo.consolidado.ver')).toBe(false);
    expect(alvo.pode('grupo.intragrupo.operar')).toBe(false);
    expect(alvo.listarPermissoes()).toEqual(ator({ papel: 'operador' }).listarPermissoes());
  });

  it('permissão de empresa forçada nas extras do grupo (sem checagem de tipo) é descartada', () => {
    const dados = semChecagemDeTipo(
      JSON.stringify({
        usuarioId: USUARIO,
        organizacaoId: EMPRESA,
        papel: 'leitura',
        grupo: { grupoId: GRUPO, papel: 'gestor_grupo', permissoesExtra: ['bancario.movimentar'] },
      }),
    );
    expect(Ator.doVinculo(dados, TODOS_OS_MODULOS).pode('bancario.movimentar')).toBe(false);
  });

  it('RN-16: gestor com grupo.consolidado.ver negada mantém o grupoId, mas pode() é falso', () => {
    const alvo = ator({
      grupo: { grupoId: GRUPO, papel: 'gestor_grupo', permissoesNegadas: ['grupo.consolidado.ver'] },
    });
    expect(alvo.grupoId).toBe(GRUPO);
    expect(alvo.pode('grupo.consolidado.ver')).toBe(false);
    expect(alvo.pode('grupo.intragrupo.operar')).toBe(true);
  });
});

describe('Ator.sistema', () => {
  it('é sistema, sem usuário, sem grupo e não pode nada', () => {
    const alvo = Ator.sistema(EMPRESA);
    expect(alvo.ehSistema()).toBe(true);
    expect(alvo.usuarioId).toBeNull();
    expect(alvo.organizacaoId).toBe(EMPRESA);
    expect(alvo.papel).toBe('sistema');
    expect(alvo.grupoId).toBeNull();
    expect(alvo.listarPermissoes()).toEqual([]);
    for (const permissao of PERMISSOES) expect(alvo.pode(permissao), permissao).toBe(false);
  });
});

describe('Ator: imutabilidade', () => {
  it('mutar os arrays de entrada depois de criar não muda o Ator', () => {
    const extras: PermissaoDaEmpresa[] = ['baixas.registrar'];
    const negadas: PermissaoDaEmpresa[] = ['titulos.editar'];
    const alvo = ator({ papel: 'operador', permissoesExtra: extras, permissoesNegadas: negadas });
    const antes = alvo.listarPermissoes();

    extras.push('baixas.estornar');
    extras.splice(0, 1);
    negadas.push('titulos.ver');
    negadas.splice(0, 1);

    expect(alvo.listarPermissoes()).toEqual(antes);
    expect(alvo.pode('baixas.registrar')).toBe(true);
    expect(alvo.pode('baixas.estornar')).toBe(false);
    expect(alvo.pode('titulos.editar')).toBe(false);
  });

  it('mutar o array devolvido por listarPermissoes não muda o Ator', () => {
    const alvo = ator({ papel: 'leitura' });
    const lista = alvo.listarPermissoes();
    lista.push('organizacao.gerenciar');
    expect(alvo.pode('organizacao.gerenciar')).toBe(false);
    expect(alvo.listarPermissoes()).not.toContain('organizacao.gerenciar');
  });
});

describe('Ator.noBanco (S1.5: banco.comTenant(ator.noBanco(), ...))', () => {
  it('devolve só o usuário e a empresa do vínculo', () => {
    expect(ator({ grupo: { grupoId: GRUPO, papel: 'gestor_grupo' } }).noBanco()).toEqual({
      usuarioId: USUARIO,
      organizacaoId: EMPRESA,
    });
  });

  it('ator de sistema lança (o worker usa comSistema)', () => {
    expect(() => Ator.sistema(EMPRESA).noBanco()).toThrow(/ator de sistema/);
  });

  it('ator sem empresa lança', () => {
    expect(() => ator({ organizacaoId: '' }).noBanco()).toThrow(/sem empresa/);
  });
});
