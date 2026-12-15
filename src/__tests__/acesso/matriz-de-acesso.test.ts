// S1.9 · a matriz de acesso que as suítes de integração percorrem sai do contrato (docs/04 P07).
// Aqui, sem banco: o contrato declara o que a suíte cobra (401 nas autenticadas, 403 sem_permissao
// nas que têm x-permissao) e a matriz rota × papel segue o catálogo.
import { describe, expect, it } from 'vitest';
import { PAPEIS, PERMISSOES_POR_PAPEL } from '../../domain/permissoes/catalogo.js';
import { ROTAS_DOCUMENTADAS } from '../../openapi/contrato.js';
import {
  caminhoReal,
  matrizDePapeis,
  papeisCom,
  rotasComRecursoDeEmpresa,
  rotasDoAdmin,
  rotasDoContrato,
} from './matriz-de-acesso.js';

const ROTAS = rotasDoContrato();
const AUTENTICADAS = ROTAS.filter((rota) => rota.autenticada);
const COM_PERMISSAO = ROTAS.filter((rota) => rota.permissao !== null);
const DO_ADMIN = rotasDoAdmin(ROTAS);

describe('Matriz de acesso lida do contrato (S1.9)', () => {
  it('tem uma operação por RotaDocumentada, com o mesmo operationId', () => {
    expect(ROTAS.map((rota) => rota.operacao).sort()).toEqual(
      ROTAS_DOCUMENTADAS.map((rota) => rota.operacao).sort(),
    );
  });

  it('autenticada no contrato = acesso diferente de publica no registro', () => {
    const publicas = ROTAS_DOCUMENTADAS.filter((rota) => rota.acesso === 'publica').map((r) => r.operacao);
    expect(ROTAS.filter((rota) => !rota.autenticada).map((rota) => rota.operacao)).toEqual(publicas);
  });

  it.each(AUTENTICADAS)('$nome documenta 401 nao_autenticado e sessao_invalida', (rota) => {
    expect(rota.codigos['401']).toEqual(expect.arrayContaining(['nao_autenticado', 'sessao_invalida']));
  });

  it.each(COM_PERMISSAO)('$nome documenta 403 sem_permissao e é autenticada', (rota) => {
    expect(rota.autenticada).toBe(true);
    expect(rota.codigos['403']).toContain('sem_permissao');
  });

  it.each(ROTAS.filter((rota) => rota.escrita && rota.autenticada))(
    '$nome (escrita com sessão) exige CSRF no contrato',
    (rota) => {
      expect(rota.codigos['403']).toContain('csrf_invalido');
    },
  );

  it('cada rota com x-permissao gera 5 casos, um por papel, e o catálogo decide quem passa', () => {
    const casos = matrizDePapeis(ROTAS);
    expect(casos).toHaveLength(COM_PERMISSAO.length * PAPEIS.length);
    for (const caso of casos) {
      expect(caso.permitido, `${caso.nome} × ${caso.papel}`).toBe(
        PERMISSOES_POR_PAPEL[caso.papel].includes(caso.permissao),
      );
    }
  });

  it('papeisCom segue o catálogo: equipe.gerenciar só admin_empresa; titulos.ver os 5 papéis', () => {
    expect(papeisCom('equipe.gerenciar')).toEqual(['admin_empresa']);
    expect(papeisCom('titulos.ver')).toEqual([...PAPEIS]);
  });

  it('permissão de grupo na rota falha avisando que a matriz do grupo ainda não existe', () => {
    const [base] = COM_PERMISSAO;
    expect(base).toBeDefined();
    if (base === undefined) return;
    const deGrupo = { ...base, permissao: 'grupo.consolidado.ver' };
    expect(() => matrizDePapeis([deGrupo])).toThrow(/não é de empresa/);
  });

  it('caminhoReal troca cada {param} (o informado ou um UUID novo) e põe o prefixo', () => {
    const [comId] = ROTAS.filter((rota) => rota.parametrosDeCaminho.length > 0);
    expect(comId).toBeDefined();
    if (comId === undefined) return;
    const [nome = ''] = comId.parametrosDeCaminho;
    expect(caminhoReal(comId, { [nome]: 'abc' })).toBe(`/api/v1${comId.caminho.replace(`{${nome}}`, 'abc')}`);
    expect(caminhoReal(comId)).toMatch(/^\/api\/v1\/.*[0-9a-f]{8}-[0-9a-f]{4}-7/);
  });
});

describe('Rotas x-somente-admin-plataforma no contrato (S2.3)', () => {
  it('o contrato tem rotas do admin da plataforma e são as acesso admin_plataforma do registro', () => {
    expect(DO_ADMIN.length).toBeGreaterThan(0);
    const doRegistro = ROTAS_DOCUMENTADAS.filter((rota) => rota.acesso === 'admin_plataforma');
    expect(DO_ADMIN.map((rota) => rota.operacao).sort()).toEqual(doRegistro.map((r) => r.operacao).sort());
  });

  it.each(DO_ADMIN)('$nome é autenticada, sem x-permissao nem x-modulo', (rota) => {
    expect(rota.autenticada).toBe(true);
    expect(rota.permissao).toBeNull();
    expect(rota.modulo).toBeNull();
  });

  it.each(DO_ADMIN)('$nome documenta 403 somente_admin_plataforma e 401 de sessão', (rota) => {
    expect(rota.codigos['403']).toContain('somente_admin_plataforma');
    expect(rota.codigos['401']).toEqual(expect.arrayContaining(['nao_autenticado', 'sessao_invalida']));
  });

  it('nenhuma rota fora do admin documenta somente_admin_plataforma', () => {
    const outras = ROTAS.filter((rota) => !rota.somenteAdminPlataforma);
    expect(outras.filter((rota) => (rota.codigos['403'] ?? []).includes('somente_admin_plataforma'))).toEqual(
      [],
    );
  });

  it('as rotas do admin ficam fora do 404 entre empresas e fora da matriz por papel', () => {
    const doAdmin = new Set(DO_ADMIN.map((rota) => rota.operacao));
    expect(rotasComRecursoDeEmpresa(ROTAS).filter((rota) => doAdmin.has(rota.operacao))).toEqual([]);
    expect(matrizDePapeis(ROTAS).filter((caso) => doAdmin.has(caso.rota.operacao))).toEqual([]);
  });
});
