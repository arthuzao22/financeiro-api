import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

/** O que o login precisa saber do usuário (`auth_usuario_por_email`, sem contexto). */
export interface Credenciais {
  readonly id: string;
  readonly senhaHash: string;
  readonly ativo: boolean;
  readonly bloqueadoAte: Date | null;
}

/** Dados do próprio usuário que o painel mostra (nunca o `senha_hash`). */
export interface Perfil {
  readonly id: string;
  readonly nome: string;
  readonly email: string;
  readonly adminPlataforma: boolean;
}

export interface Bloqueio {
  readonly usuarioId: string;
  readonly ate: Date;
}

const LinhaCredenciais = z.object({
  id: z.uuid(),
  senha_hash: z.string(),
  ativo: z.boolean(),
  bloqueado_ate: z.date().nullable(),
});

const LinhaFalhas = z.object({ falhas_login: z.number().int() });

/**
 * `usuarios` do ponto de vista do login. A leitura por e-mail é a única sem contexto e passa pela
 * função `auth_usuario_por_email` (`docs/02` §5.4); o resto roda em `comUsuario(id)`.
 */
export class UsuariosRepository {
  async obterCredenciais(tx: Tx, email: string): Promise<Credenciais | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, senha_hash, ativo, bloqueado_ate FROM auth_usuario_por_email(${email}::citext)`;
    if (linhas.length === 0) return null;
    const linha = LinhaCredenciais.parse(linhas[0]);
    return {
      id: linha.id,
      senhaHash: linha.senha_hash,
      ativo: linha.ativo,
      bloqueadoAte: linha.bloqueado_ate,
    };
  }

  async obterPerfil(tx: Tx, usuarioId: string): Promise<Perfil> {
    return tx.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
      select: { id: true, nome: true, email: true, adminPlataforma: true },
    });
  }

  /**
   * Soma uma falha e devolve quantas falhas seguidas a conta tem agora; null se a conta está
   * bloqueada (outra requisição bloqueou no meio do caminho): nada muda.
   */
  async registrarFalha(tx: Tx, usuarioId: string): Promise<number | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      UPDATE usuarios SET falhas_login = falhas_login + 1, updated_at = now()
       WHERE id = ${usuarioId}::uuid AND (bloqueado_ate IS NULL OR bloqueado_ate <= now())
      RETURNING falhas_login`;
    if (linhas.length === 0) return null;
    return LinhaFalhas.parse(linhas[0]).falhas_login;
  }

  /**
   * Bloqueia e zera a contagem (depois do bloqueio, mais 5 falhas bloqueiam de novo). Conta já
   * bloqueada não muda: nem zera o contador nem estende o bloqueio.
   */
  async bloquear(tx: Tx, bloqueio: Bloqueio): Promise<void> {
    await tx.$executeRaw`
      UPDATE usuarios SET falhas_login = 0, bloqueado_ate = ${bloqueio.ate}, updated_at = now()
       WHERE id = ${bloqueio.usuarioId}::uuid AND (bloqueado_ate IS NULL OR bloqueado_ate <= now())`;
  }

  /**
   * Login aceito: zera falhas e bloqueio e grava o último login, só se a conta não estiver
   * bloqueada agora (o bloqueio pode ter chegado depois da leitura). `false`: bloqueada.
   */
  async registrarSucesso(tx: Tx, usuarioId: string): Promise<boolean> {
    const alteradas = await tx.$executeRaw`
      UPDATE usuarios SET falhas_login = 0, bloqueado_ate = NULL, ultimo_login_em = now(), updated_at = now()
       WHERE id = ${usuarioId}::uuid AND (bloqueado_ate IS NULL OR bloqueado_ate <= now())`;
    return alteradas === 1;
  }
}
