import { z } from 'zod';
import {
  ehSenhaInutilizavel,
  MARCADOR_SENHA_INUTILIZAVEL,
} from '../../../domain/autenticacao/politica-de-senha.js';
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

/** Para o e-mail enviado pelo worker (`comSistema`). */
export interface Contato {
  readonly email: string;
  readonly ativo: boolean;
}

export interface TrocaDeSenha {
  readonly usuarioId: string;
  /** Argon2id da senha nova. */
  readonly senhaHash: string;
  /** Aceite de convite: só troca se a senha atual for a inutilizável (`'!'`). */
  readonly somenteSemSenha: boolean;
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

const LinhaId = z.object({ id: z.uuid() });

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

  async obterContato(tx: Tx, usuarioId: string): Promise<Contato | null> {
    return tx.usuario.findUnique({ where: { id: usuarioId }, select: { email: true, ativo: true } });
  }

  /** `false` enquanto a senha for a inutilizável (`'!'`): o convidado ainda não definiu a dele. */
  async temSenha(tx: Tx, usuarioId: string): Promise<boolean> {
    const { senhaHash } = await tx.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
      select: { senhaHash: true },
    });
    return !ehSenhaInutilizavel(senhaHash);
  }

  /**
   * Senha nova pelo link do e-mail: zera falhas e bloqueio (D28) e marca o e-mail como verificado
   * (o trigger só aceita na mesma transação que consumiu o token). `false` se nada mudou (no
   * aceite, a senha deixou de ser a inutilizável no meio do caminho).
   */
  async definirSenha(tx: Tx, troca: TrocaDeSenha): Promise<boolean> {
    const { usuarioId, senhaHash, somenteSemSenha } = troca;
    const alteradas = await tx.$executeRaw`
      UPDATE usuarios
         SET senha_hash = ${senhaHash}, falhas_login = 0, bloqueado_ate = NULL,
             email_verificado_em = COALESCE(email_verificado_em, now()),
             versao = versao + 1, updated_at = now()
       WHERE id = ${usuarioId}::uuid
         AND (NOT ${somenteSemSenha} OR left(senha_hash, 1) = ${MARCADOR_SENHA_INUTILIZAVEL})`;
    return alteradas === 1;
  }

  /** Aceite de convite com sessão: o link do e-mail prova o e-mail (mesma transação do token). */
  async marcarEmailVerificado(tx: Tx, usuarioId: string): Promise<void> {
    await tx.$executeRaw`
      UPDATE usuarios SET email_verificado_em = now(), versao = versao + 1, updated_at = now()
       WHERE id = ${usuarioId}::uuid AND email_verificado_em IS NULL`;
  }

  /** Admin da plataforma com a conta ativa (`exigirAdminPlataforma`, S2.3); lido em `comUsuario`. */
  async ehAdminAtivo(tx: Tx, usuarioId: string): Promise<boolean> {
    const admins = await tx.usuario.count({ where: { id: usuarioId, adminPlataforma: true, ativo: true } });
    return admins === 1;
  }

  /** Id do usuário pelo e-mail (citext), em `comSistema`: só o script de reset do 2FA usa. */
  async obterIdPorEmail(tx: Tx, email: string): Promise<string | null> {
    const linhas = await tx.$queryRaw<unknown[]>`SELECT id FROM usuarios WHERE email = ${email}::citext`;
    if (linhas.length === 0) return null;
    return LinhaId.parse(linhas[0]).id;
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
   * bloqueada não muda: nem zera o contador nem estende o bloqueio. `true` se bloqueou agora.
   */
  async bloquear(tx: Tx, bloqueio: Bloqueio): Promise<boolean> {
    const alteradas = await tx.$executeRaw`
      UPDATE usuarios SET falhas_login = 0, bloqueado_ate = ${bloqueio.ate}, updated_at = now()
       WHERE id = ${bloqueio.usuarioId}::uuid AND (bloqueado_ate IS NULL OR bloqueado_ate <= now())`;
    return alteradas === 1;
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
