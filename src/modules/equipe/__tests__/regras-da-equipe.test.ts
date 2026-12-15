import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel, PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { MODULOS } from '../../../domain/permissoes/modulos.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import {
  NaoConcederAlemDoProprioRegra,
  type ContextoDeConcessao,
} from '../regras/nao-conceder-alem-do-proprio.regra.js';
import { ehAdminEfetivo } from '../regras/nao-remover-ultimo-admin.regra.js';
import type { AcessoDoMembro } from '../repositories/equipe.repository.js';

const regra = new NaoConcederAlemDoProprioRegra();

interface OpcoesDoAtor {
  readonly extras?: PermissaoDaEmpresa[];
  readonly negadas?: PermissaoDaEmpresa[];
  /** Módulos ativos da empresa do ator; padrão: todos (os testes do teto não dependem do plano). */
  readonly modulos?: ModulosAtivos;
}

const TODOS = ModulosAtivos.daAssinatura([...MODULOS]);
const SEM_ASSINATURA = ModulosAtivos.semAssinatura();

function ator(papel: Papel, opcoes: OpcoesDoAtor = {}): Ator {
  const dados = {
    usuarioId: '019b0000-0000-7000-8000-000000000001',
    organizacaoId: '019b0000-0000-7000-8000-000000000002',
    papel,
    permissoesExtra: opcoes.extras ?? [],
    permissoesNegadas: opcoes.negadas ?? [],
  };
  return Ator.doVinculo(dados, opcoes.modulos ?? TODOS);
}

const financeiroComExtra = ator('financeiro', { extras: ['equipe.gerenciar'] });
const admin = ator('admin_empresa');

function acesso(
  papel: Papel,
  extras: PermissaoDaEmpresa[] = [],
  negadas: PermissaoDaEmpresa[] = [],
): AcessoDoMembro {
  return { papel, permissoesExtra: extras, permissoesNegadas: negadas };
}

async function erroDe(contexto: ContextoDeConcessao): Promise<ErroRegra> {
  try {
    await regra.verificar(contexto);
  } catch (erro) {
    if (erro instanceof ErroRegra) return erro;
    throw erro;
  }
  throw new Error('era esperado ErroRegra');
}

describe('NaoConcederAlemDoProprioRegra (D32 (k))', () => {
  it('admin efetivo atribui admin_empresa e dá as extras reservadas', async () => {
    await expect(
      regra.verificar({
        ator: admin,
        antes: null,
        depois: acesso('admin_empresa', ['equipe.gerenciar', 'organizacao.gerenciar']),
      }),
    ).resolves.toBeUndefined();
  });

  it('não-admin atribuindo admin_empresa → concessao_acima_do_proprio com detalhes.papel', async () => {
    const erro = await erroDe({ ator: financeiroComExtra, antes: null, depois: acesso('admin_empresa') });
    expect(erro.codigo).toBe('concessao_acima_do_proprio');
    expect(erro.detalhes).toEqual({ papel: 'admin_empresa' });
  });

  it('admin com equipe.gerenciar negada não é admin efetivo: não atribui admin_empresa', async () => {
    const semGerenciar = ator('admin_empresa', { negadas: ['equipe.gerenciar'] });
    const erro = await erroDe({ ator: semGerenciar, antes: null, depois: acesso('admin_empresa') });
    expect(erro.detalhes).toEqual({ papel: 'admin_empresa' });
  });

  it('quem já era admin_empresa continua (não é atribuição) quando o não-admin mexe em outra coisa', async () => {
    await expect(
      regra.verificar({
        ator: financeiroComExtra,
        antes: acesso('admin_empresa'),
        depois: acesso('admin_empresa', [], ['dre.ver']),
      }),
    ).resolves.toBeUndefined();
  });

  it.each([['equipe.gerenciar'], ['organizacao.gerenciar']] as const)(
    'não-admin dando a extra reservada %s → detalhes.permissoes',
    async (permissao) => {
      const erro = await erroDe({
        ator: financeiroComExtra,
        antes: null,
        depois: acesso('leitura', [permissao]),
      });
      expect(erro.detalhes).toEqual({ permissoes: [permissao] });
    },
  );

  it('extra que o ator não tem → recusada (só ela, as outras passam)', async () => {
    const erro = await erroDe({
      ator: financeiroComExtra,
      antes: null,
      depois: acesso('leitura', ['dre.ver', 'auditoria.ver', 'titulos.aprovar']),
    });
    expect(erro.detalhes).toEqual({ permissoes: ['auditoria.ver', 'titulos.aprovar'] });
  });

  it('admin com uma permissão negada não a concede', async () => {
    const erro = await erroDe({
      ator: ator('admin_empresa', { negadas: ['baixas.estornar'] }),
      antes: null,
      depois: acesso('operador', ['baixas.estornar']),
    });
    expect(erro.detalhes).toEqual({ permissoes: ['baixas.estornar'] });
  });

  it('extra reservada que já estava gravada não é concessão', async () => {
    await expect(
      regra.verificar({
        ator: financeiroComExtra,
        antes: acesso('leitura', ['organizacao.gerenciar']),
        depois: acesso('operador', ['organizacao.gerenciar', 'dre.ver']),
      }),
    ).resolves.toBeUndefined();
  });

  it('retirar extra e negar qualquer permissão não são concessão', async () => {
    await expect(
      regra.verificar({
        ator: financeiroComExtra,
        antes: acesso('leitura', ['organizacao.gerenciar']),
        depois: acesso('leitura', [], ['auditoria.ver', 'equipe.gerenciar']),
      }),
    ).resolves.toBeUndefined();
  });
});

describe('NaoConcederAlemDoProprioRegra × módulos desligados (D32 (k), D34)', () => {
  it('D34: admin sem dre ativo concede dre.ver como extra (pré-configuração; o teto é o do vínculo)', async () => {
    const adminSemPlano = ator('admin_empresa', { modulos: SEM_ASSINATURA });
    expect(adminSemPlano.pode('dre.ver')).toBe(false);
    await expect(
      regra.verificar({ ator: adminSemPlano, antes: null, depois: acesso('operador', ['dre.ver']) }),
    ).resolves.toBeUndefined();
  });

  it('D34: admin sem plano segue admin efetivo (equipe.gerenciar é do nucleo) e dá as reservadas', async () => {
    const adminSemPlano = ator('admin_empresa', { modulos: SEM_ASSINATURA });
    await expect(
      regra.verificar({
        ator: adminSemPlano,
        antes: null,
        depois: acesso('admin_empresa', ['equipe.gerenciar', 'organizacao.gerenciar']),
      }),
    ).resolves.toBeUndefined();
  });

  it('D34: com o módulo desligado, quem tem a permissão negada no vínculo segue sem concedê-la', async () => {
    const erro = await erroDe({
      ator: ator('admin_empresa', { negadas: ['dre.ver'], modulos: SEM_ASSINATURA }),
      antes: null,
      depois: acesso('operador', ['dre.ver']),
    });
    expect(erro.detalhes).toEqual({ permissoes: ['dre.ver'] });
  });

  it('D34: o módulo ligado não amplia o teto: extra fora do vínculo segue recusada', async () => {
    const erro = await erroDe({
      ator: ator('financeiro', { modulos: TODOS }),
      antes: null,
      depois: acesso('operador', ['titulos.aprovar']),
    });
    expect(erro.detalhes).toEqual({ permissoes: ['titulos.aprovar'] });
  });
});

describe('ehAdminEfetivo (D32 (b))', () => {
  it.each([
    [{ status: 'ativo', papel: 'admin_empresa', permissoesNegadas: [] }, true],
    [{ status: 'ativo', papel: 'admin_empresa', permissoesNegadas: ['dre.ver'] }, true],
    [{ status: 'ativo', papel: 'admin_empresa', permissoesNegadas: ['equipe.gerenciar'] }, false],
    [{ status: 'suspenso', papel: 'admin_empresa', permissoesNegadas: [] }, false],
    [{ status: 'convidado', papel: 'admin_empresa', permissoesNegadas: [] }, false],
    [{ status: 'ativo', papel: 'financeiro', permissoesNegadas: [] }, false],
  ] as const)('%o → %s', (situacao, esperado) => {
    expect(ehAdminEfetivo(situacao)).toBe(esperado);
  });
});
