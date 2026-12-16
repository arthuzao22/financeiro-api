// S1.8 · seed local (docs/04 P07): roda o ExecutorDeSeed duas vezes no banco de teste e confere
// idempotência, grupo com titular membro, os 5 papéis, e-mail verificado e login com a senha.
// S3.3: cada empresa do seed nasce com a cópia do modelo do plano de contas.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PAPEIS } from '../../../../domain/permissoes/catalogo.js';
import { PoliticaDeSenha } from '../../../../domain/autenticacao/politica-de-senha.js';
import { montarCopiaDoModelo } from '../../../../composicao/plano-de-contas.js';
import { HasherDeSenha } from '../../../seguranca/hasher-de-senha.js';
import {
  banco,
  encerrarTudo,
  novaApp,
  tentarLogin,
} from '../../../../modules/auth/__tests__/cenario-de-auth.js';
import { ErroDoSeed } from '../erro-do-seed.js';
import { ExecutorDeSeed } from '../executor-de-seed.js';
import { PLANO_DO_SEED } from '../plano-do-seed.js';
import { RepositorioDoSeed } from '../repositorio-do-seed.js';
import type { ResumoDoSeed } from '../resumo-do-seed.js';

const SENHA = 'Seed-De-Teste-Integracao-42';
const EMAILS = PLANO_DO_SEED.usuarios.map((u) => u.email);
const DOCUMENTOS = PLANO_DO_SEED.empresas.map((e) => e.documento);

const executor = new ExecutorDeSeed({
  banco,
  hasher: new HasherDeSenha(),
  politica: new PoliticaDeSenha(),
  repositorio: new RepositorioDoSeed(),
  planoDeContas: montarCopiaDoModelo(),
});

interface Retrato {
  readonly usuarios: { email: string; senhaHash: string; verificado: boolean; admin: boolean }[];
  readonly empresas: { id: string; documento: string; status: string; grupoId: string | null }[];
  readonly grupos: { id: string; titular: string | null; status: string }[];
  readonly vinculos: { organizacaoId: string; papel: string; status: string }[];
  readonly gestores: { grupoId: string; papel: string; status: string }[];
  readonly planosDeContas: { organizacaoId: string; linhas: number; categorias: number }[];
}

/** Só as linhas do seed (chaves naturais): o banco de teste é dividido com os outros arquivos. */
async function retratar(): Promise<Retrato> {
  return banco.comSistema(async (tx) => {
    const usuarios = await tx.usuario.findMany({
      where: { email: { in: EMAILS } },
      select: { id: true, email: true, senhaHash: true, emailVerificadoEm: true, adminPlataforma: true },
      orderBy: { email: 'asc' },
    });
    const ids = usuarios.map((u) => u.id);
    const empresas = await tx.organizacao.findMany({
      where: { documento: { in: DOCUMENTOS } },
      select: { id: true, documento: true, status: true, grupoId: true },
      orderBy: { documento: 'asc' },
    });
    const grupos = await tx.grupoEconomico.findMany({
      where: { nome: PLANO_DO_SEED.grupo.nome },
      select: { id: true, titularOrganizacaoId: true, status: true },
    });
    const vinculos = await tx.organizacaoUsuario.findMany({
      where: { usuarioId: { in: ids } },
      select: { organizacaoId: true, papel: true, status: true },
      orderBy: [{ organizacaoId: 'asc' }, { papel: 'asc' }],
    });
    const gestores = await tx.grupoUsuario.findMany({
      where: { usuarioId: { in: ids } },
      select: { grupoId: true, papel: true, status: true },
    });
    const planosDeContas = await Promise.all(
      empresas.map(async (e) => ({
        organizacaoId: e.id,
        linhas: await tx.linhaDre.count({ where: { organizacaoId: e.id } }),
        categorias: await tx.categoria.count({ where: { organizacaoId: e.id } }),
      })),
    );
    return {
      planosDeContas,
      usuarios: usuarios.map((u) => ({
        email: u.email,
        senhaHash: u.senhaHash,
        verificado: u.emailVerificadoEm !== null,
        admin: u.adminPlataforma,
      })),
      empresas,
      grupos: grupos.map((g) => ({ id: g.id, titular: g.titularOrganizacaoId, status: g.status })),
      vinculos,
      gestores,
    };
  });
}

let primeira: ResumoDoSeed;
let segunda: ResumoDoSeed;
let depoisDaPrimeira: Retrato;
let depoisDaSegunda: Retrato;

beforeAll(async () => {
  primeira = await executor.executar(SENHA);
  depoisDaPrimeira = await retratar();
  segunda = await executor.executar(SENHA);
  depoisDaSegunda = await retratar();
});

afterAll(encerrarTudo);

describe('ExecutorDeSeed', () => {
  it('cria tudo na primeira rodada e acha tudo existente na segunda', () => {
    expect(primeira.usuarios.every((u) => u.situacao === 'criado')).toBe(true);
    expect(primeira.empresas.every((e) => e.situacao === 'criado')).toBe(true);
    expect(primeira.grupo.situacao).toBe('criado');
    expect(primeira.vinculosCriados).toBe(PLANO_DO_SEED.usuarios.flatMap((u) => u.vinculos).length);
    expect(primeira.vinculosDeGrupoCriados).toBe(1);

    expect(segunda.usuarios.every((u) => u.situacao === 'existente')).toBe(true);
    expect(segunda.empresas.every((e) => e.situacao === 'existente')).toBe(true);
    expect(segunda.grupo.situacao).toBe('existente');
    expect(segunda.vinculosCriados).toBe(0);
    expect(segunda.vinculosDeGrupoCriados).toBe(0);
  });

  it('idempotente: as linhas da segunda rodada são as mesmas (contagens e hashes iguais)', () => {
    expect(depoisDaSegunda).toEqual(depoisDaPrimeira);
    expect(depoisDaSegunda.usuarios).toHaveLength(EMAILS.length);
    expect(depoisDaSegunda.empresas).toHaveLength(DOCUMENTOS.length);
    expect(depoisDaSegunda.grupos).toHaveLength(1);
  });

  it('D25: o grupo está ativo e a titular é membro dele; a avulsa não tem grupo', () => {
    const [grupo] = depoisDaSegunda.grupos;
    expect(grupo?.status).toBe('ativo');
    const titular = depoisDaSegunda.empresas.find((e) => e.id === grupo?.titular);
    expect(titular?.grupoId).toBe(grupo?.id);
    const noGrupo = depoisDaSegunda.empresas.filter((e) => e.grupoId === grupo?.id);
    expect(noGrupo).toHaveLength(2);
    expect(depoisDaSegunda.empresas.filter((e) => e.grupoId === null)).toHaveLength(1);
    expect(depoisDaSegunda.empresas.every((e) => e.status === 'ativa')).toBe(true);
    expect(depoisDaSegunda.gestores).toEqual([
      { grupoId: grupo?.id, papel: 'gestor_grupo', status: 'ativo' },
    ]);
  });

  it('S3.3: cada empresa recebe a cópia do modelo uma vez só (12 linhas e 82 categorias)', () => {
    expect(primeira.planosDeContasCopiados).toBe(DOCUMENTOS.length);
    expect(segunda.planosDeContasCopiados).toBe(0);
    expect(depoisDaSegunda.planosDeContas).toHaveLength(DOCUMENTOS.length);
    for (const plano of depoisDaSegunda.planosDeContas) {
      expect(plano).toMatchObject({ linhas: 12, categorias: 82 });
    }
  });

  it('a titular tem os 5 papéis, um usuário cada; todo vínculo está ativo', () => {
    const titularId = depoisDaSegunda.grupos[0]?.titular;
    const papeis = depoisDaSegunda.vinculos.filter((v) => v.organizacaoId === titularId).map((v) => v.papel);
    expect([...papeis].sort()).toEqual([...PAPEIS].sort());
    expect(depoisDaSegunda.vinculos.every((v) => v.status === 'ativo')).toBe(true);
    const outras = depoisDaSegunda.empresas.filter((e) => e.id !== titularId).map((e) => e.id);
    for (const empresa of outras) {
      expect(depoisDaSegunda.vinculos).toContainEqual({
        organizacaoId: empresa,
        papel: 'admin_empresa',
        status: 'ativo',
      });
    }
  });

  it('um único admin da plataforma; todos com e-mail verificado e hash Argon2id (nunca a senha)', () => {
    const admins = depoisDaSegunda.usuarios.filter((u) => u.admin).map((u) => u.email);
    expect(admins).toEqual(['admin@zflow.local']);
    expect(depoisDaSegunda.usuarios.every((u) => u.verificado)).toBe(true);
    expect(depoisDaSegunda.usuarios.every((u) => u.senhaHash.startsWith('$argon2id$'))).toBe(true);
    expect(JSON.stringify([primeira, segunda])).not.toContain(SENHA);
  });

  it('o login web funciona com a senha do seed', async () => {
    const resposta = await tentarLogin(novaApp(), 'financeiro@zflow.local', SENHA);
    expect(resposta.status).toBe(200);
  });

  it('recusa senha fora da PoliticaDeSenha antes de gravar', async () => {
    await expect(executor.executar('curta')).rejects.toThrow(
      new ErroDoSeed('SEED_SENHA recusada pela política de senha (curta)'),
    );
  });
});
