import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

export interface NovaSessao {
  readonly id: string;
  readonly usuarioId: string;
  /** sha256 do token do cookie; o token em si nunca chega ao banco. */
  readonly tokenHash: string;
  readonly organizacaoAtivaId: string | null;
  readonly expiraEm: Date;
  readonly ip: string | null;
  readonly userAgent: string | null;
}

/** Sessão aberta, dentro da validade e de usuário ativo (`auth_sessao_por_token`). */
export interface SessaoAberta {
  readonly id: string;
  readonly usuarioId: string;
  readonly organizacaoAtivaId: string | null;
  readonly ultimoUsoEm: Date;
}

export interface TrocaDeOrganizacao {
  readonly sessaoId: string;
  readonly usuarioId: string;
  readonly organizacaoId: string;
}

export interface ChaveDaSessaoNaEmpresa {
  readonly usuarioId: string;
  readonly organizacaoId: string;
}

const LinhaSessao = z.object({
  id: z.uuid(),
  usuario_id: z.uuid(),
  organizacao_ativa_id: z.uuid().nullable(),
  ultimo_uso_em: z.date(),
});

/** O user-agent vem do cliente: sem teto, qualquer um enche a tabela. */
const LIMITE_USER_AGENT = 512;

/** Sessões web (cookie `sid`). Só o hash do token é guardado. */
export class SessoesRepository {
  /** `createMany` (sem RETURNING): o id nasce na aplicação. */
  async criar(tx: Tx, sessao: NovaSessao): Promise<void> {
    const userAgent = sessao.userAgent?.slice(0, LIMITE_USER_AGENT) ?? null;
    await tx.sessao.createMany({ data: [{ ...sessao, userAgent }] });
  }

  /** Leitura sem contexto, só pela função `auth_sessao_por_token` (`docs/02` §5.4). */
  async obterAbertaPorHash(tx: Tx, tokenHash: string): Promise<SessaoAberta | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, usuario_id, organizacao_ativa_id, ultimo_uso_em FROM auth_sessao_por_token(${tokenHash})`;
    if (linhas.length === 0) return null;
    const linha = LinhaSessao.parse(linhas[0]);
    return {
      id: linha.id,
      usuarioId: linha.usuario_id,
      organizacaoAtivaId: linha.organizacao_ativa_id,
      ultimoUsoEm: linha.ultimo_uso_em,
    };
  }

  async registrarUso(tx: Tx, sessaoId: string): Promise<void> {
    await tx.sessao.updateMany({
      where: { id: sessaoId, revogadaEm: null },
      data: { ultimoUsoEm: new Date() },
    });
  }

  /** Revoga só se ainda estiver aberta (sessão revogada não muda mais: trigger). */
  async revogar(tx: Tx, sessaoId: string): Promise<void> {
    await tx.sessao.updateMany({
      where: { id: sessaoId, revogadaEm: null },
      data: { revogadaEm: new Date() },
    });
  }

  /** Senha redefinida: derruba todas as sessões abertas do usuário. Devolve quantas. */
  async revogarTodas(tx: Tx, usuarioId: string): Promise<number> {
    const { count } = await tx.sessao.updateMany({
      where: { usuarioId, revogadaEm: null },
      data: { revogadaEm: new Date() },
    });
    return count;
  }

  /**
   * Vínculo suspenso (S1.7): revoga as sessões abertas do usuário cuja empresa ativa é esta, com o
   * relógio do banco. Roda em `comTenant` da empresa: o RLS de `sessoes` deixa a empresa ativa da
   * sessão só preencher `revogada_em` (trigger `sessoes_proteger`). As de outras empresas seguem.
   * Devolve quantas.
   */
  async revogarDoUsuarioNaEmpresa(tx: Tx, chave: ChaveDaSessaoNaEmpresa): Promise<number> {
    return tx.$executeRaw`
      UPDATE sessoes SET revogada_em = now()
       WHERE usuario_id = ${chave.usuarioId}::uuid
         AND organizacao_ativa_id = ${chave.organizacaoId}::uuid
         AND revogada_em IS NULL`;
  }

  /**
   * Empresa suspensa pela plataforma (S2.4b): revoga todas as sessões abertas cuja empresa ativa é
   * esta, de qualquer usuário, com o relógio do banco. Roda em `comAdmin` (o RLS e o trigger
   * `sessoes_proteger` deixam o admin revogar). Devolve quantas.
   */
  async revogarDaEmpresa(tx: Tx, organizacaoId: string): Promise<number> {
    return tx.$executeRaw`
      UPDATE sessoes SET revogada_em = now()
       WHERE organizacao_ativa_id = ${organizacaoId}::uuid AND revogada_em IS NULL`;
  }

  /**
   * Segundo fator confirmado nesta sessão (S2.4a): `segundo_fator_em` só passa de nulo para um
   * valor (trigger). Já marcada ou revogada: não muda nada.
   */
  async marcarSegundoFator(tx: Tx, sessaoId: string): Promise<void> {
    await tx.sessao.updateMany({
      where: { id: sessaoId, revogadaEm: null, segundoFatorEm: null },
      data: { segundoFatorEm: new Date() },
    });
  }

  /** A sessão já confirmou o segundo fator? (`false` também se não existe ou foi revogada.) */
  async segundoFatorConfirmado(tx: Tx, sessaoId: string): Promise<boolean> {
    const sessao = await tx.sessao.findFirst({
      where: { id: sessaoId, revogadaEm: null },
      select: { segundoFatorEm: true },
    });
    return (sessao?.segundoFatorEm ?? null) !== null;
  }

  /** `false` se a sessão foi revogada no meio do caminho (corrida com o logout). */
  async definirOrganizacao(tx: Tx, troca: TrocaDeOrganizacao): Promise<boolean> {
    const { count } = await tx.sessao.updateMany({
      where: { id: troca.sessaoId, usuarioId: troca.usuarioId, revogadaEm: null },
      data: { organizacaoAtivaId: troca.organizacaoId, ultimoUsoEm: new Date() },
    });
    return count === 1;
  }
}
