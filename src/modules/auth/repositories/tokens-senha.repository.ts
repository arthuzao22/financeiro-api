import { z } from 'zod';
import {
  FINALIDADES_TOKEN_SENHA,
  type FinalidadeGravada,
  type FinalidadeTokenSenha,
  type HistoricoDeRedefinicoes,
} from '../../../domain/autenticacao/politica-de-token-senha.js';
import type { Tx } from '../../../infra/db/banco.js';

/** Token não usado, dentro da validade e de usuário ativo (`auth_token_senha_por_hash`). */
export interface TokenSenhaValido {
  readonly id: string;
  readonly usuarioId: string;
  /** Só no convite: a empresa do vínculo convidado. */
  readonly organizacaoId: string | null;
  readonly finalidade: FinalidadeGravada;
}

export interface NovoTokenSenha {
  readonly id: string;
  readonly usuarioId: string;
  readonly organizacaoId: string | null;
  readonly finalidade: FinalidadeTokenSenha;
  /** sha256 do token do link; o token em si nunca chega ao banco. */
  readonly tokenHash: string;
  readonly expiraEm: Date;
}

/**
 * Links que um novo anula: do usuário, da finalidade e, no convite, da mesma empresa (o convite
 * de outra empresa segue valendo). Na redefinição `organizacaoId` é null (CHECK do banco).
 */
export interface ChaveTokenSenha {
  readonly usuarioId: string;
  readonly finalidade: FinalidadeTokenSenha;
  readonly organizacaoId: string | null;
}

export interface ConsultaDeHistorico {
  readonly usuarioId: string;
  /** Início da janela do teto (`PoliticaDeTokenSenha.inicioDaJanela`). */
  readonly desde: Date;
}

const LinhaToken = z.object({
  id: z.uuid(),
  usuario_id: z.uuid(),
  organizacao_id: z.uuid().nullable(),
  finalidade: z.enum(FINALIDADES_TOKEN_SENHA),
});

/**
 * `tokens_senha` (redefinição e convite). A leitura pelo hash do link é a única sem contexto e
 * passa pela função `auth_token_senha_por_hash` (`docs/02` §5.4); o consumo e a emissão rodam no
 * contexto do usuário, da empresa do convite ou do sistema (worker).
 */
export class TokensSenhaRepository {
  async obterValidoPorHash(tx: Tx, tokenHash: string): Promise<TokenSenhaValido | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, usuario_id, organizacao_id, finalidade FROM auth_token_senha_por_hash(${tokenHash})`;
    if (linhas.length === 0) return null;
    const linha = LinhaToken.parse(linhas[0]);
    return {
      id: linha.id,
      usuarioId: linha.usuario_id,
      organizacaoId: linha.organizacao_id,
      finalidade: linha.finalidade,
    };
  }

  /**
   * Uso único: marca como usado só se ainda não foi e não venceu. `false` quando outra requisição
   * usou antes (corrida) ou o prazo acabou entre a leitura e aqui.
   */
  async consumir(tx: Tx, id: string): Promise<boolean> {
    const agora = new Date();
    const { count } = await tx.tokenSenha.updateMany({
      where: { id, usadoEm: null, expiraEm: { gt: agora } },
      data: { usadoEm: agora },
    });
    return count === 1;
  }

  /** Ritmo da redefinição: o link pendente mais recente e quantos saíram na janela. */
  async historicoDeRedefinicoes(tx: Tx, consulta: ConsultaDeHistorico): Promise<HistoricoDeRedefinicoes> {
    const { usuarioId, desde } = consulta;
    const finalidade = 'redefinir_senha';
    const ultima = await tx.tokenSenha.findFirst({
      where: { usuarioId, finalidade, usadoEm: null },
      select: { createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    const emitidasNaJanela = await tx.tokenSenha.count({
      where: { usuarioId, finalidade, createdAt: { gte: desde } },
    });
    return { ultimaPendenteCriadaEm: ultima?.createdAt ?? null, emitidasNaJanela };
  }

  /** Links de convite emitidos para o usuário desde o instante dado, de todas as empresas. */
  async contarConvitesDesde(tx: Tx, consulta: ConsultaDeHistorico): Promise<number> {
    return tx.tokenSenha.count({
      where: { usuarioId: consulta.usuarioId, finalidade: 'convite', createdAt: { gte: consulta.desde } },
    });
  }

  /** Um link novo (ou uma senha redefinida) anula os pendentes da mesma chave. */
  async anularPendentes(tx: Tx, chave: ChaveTokenSenha): Promise<void> {
    await tx.tokenSenha.updateMany({ where: { ...chave, usadoEm: null }, data: { usadoEm: new Date() } });
  }

  /** `createMany` (sem RETURNING): o id nasce na aplicação. */
  async criar(tx: Tx, token: NovoTokenSenha): Promise<void> {
    await tx.tokenSenha.createMany({ data: [{ ...token }] });
  }
}
