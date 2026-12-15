import pg from 'pg';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { banco, criarUsuario } from '../../auth/__tests__/cenario-de-auth.js';

/**
 * S2.3 · cenário do admin da plataforma para os testes de integração. `admin_plataforma` fica fora
 * do GRANT de UPDATE do papel da aplicação (a aplicação nunca promove nem rebaixa ninguém): o
 * rebaixamento é feito pelo dono do schema (`TEST_DATABASE_URL_MIGRACAO`), como a operação faria.
 */

export interface AdminDeTeste {
  readonly id: string;
  readonly email: string;
}

let dono: pg.Pool | undefined;

function poolDoDono(): pg.Pool {
  dono ??= new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });
  return dono;
}

/** Fecha a conexão do dono do schema, se foi aberta. Chame no `afterAll`. */
export async function encerrarDono(): Promise<void> {
  const pool = dono;
  dono = undefined;
  if (pool !== undefined) await pool.end();
}

/**
 * Admin da plataforma ativo, sem vínculo com empresa (como o do seed). Nasce em `comSistema`, com o
 * hash da senha de teste copiado de um usuário comum.
 */
export async function criarAdmin(): Promise<AdminDeTeste> {
  const molde = await criarUsuario();
  const id = novoUuidV7();
  const email = `admin-${id}@teste.local`;
  await banco.comSistema(async (tx) => {
    const { senhaHash } = await tx.usuario.findUniqueOrThrow({
      where: { id: molde.id },
      select: { senhaHash: true },
    });
    await tx.usuario.createMany({
      data: [{ id, nome: 'Admin Teste', email, senhaHash, adminPlataforma: true }],
    });
  });
  return { id, email };
}

/** Tira o papel de admin da plataforma (dono do schema: a aplicação não tem GRANT na coluna). */
export async function tirarAdminPlataforma(usuarioId: string): Promise<void> {
  await poolDoDono().query('update usuarios set admin_plataforma = false where id = $1', [usuarioId]);
}

/** Desativa a conta (`usuarios.ativo = false`), como a plataforma faria. */
export async function desativarUsuario(usuarioId: string): Promise<void> {
  await banco.comSistema(async (tx) =>
    tx.usuario.updateMany({ where: { id: usuarioId }, data: { ativo: false } }),
  );
}

/** O plano que cobre a assinatura (o `assinar` do cenário de auth cria um plano próprio). */
export async function planoDaAssinatura(assinaturaId: string): Promise<string> {
  const { planoId } = await banco.comSistema(async (tx) =>
    tx.assinaturaPlataforma.findUniqueOrThrow({ where: { id: assinaturaId }, select: { planoId: true } }),
  );
  return planoId;
}
