import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

/** Cadastro do 2FA de um usuário, como a aplicação o usa (o segredo continua cifrado). */
export interface CadastroDoSegundoFator {
  readonly usuarioId: string;
  /** `v1:iv:tag:dado` (AES-256-GCM, AAD = `usuario_id`). */
  readonly segredoCifrado: string;
  /** Null = cadastro pendente (o primeiro código válido ativa). */
  readonly ativadoEm: Date | null;
  /** Último passo TOTP aceito (anti-replay); null se nunca usou. */
  readonly ultimoPasso: number | null;
  readonly quantidadeDeCodigos: number;
}

export interface SegredoPendente {
  readonly usuarioId: string;
  readonly segredoCifrado: string;
}

export interface Ativacao {
  readonly usuarioId: string;
  readonly passo: number;
  readonly codigosHash: readonly string[];
}

export interface PassoAceito {
  readonly usuarioId: string;
  readonly passo: number;
}

export interface CodigosNovos {
  readonly usuarioId: string;
  readonly codigosHash: readonly string[];
}

const LinhaCadastro = z.object({
  usuario_id: z.uuid(),
  segredo_cifrado: z.string(),
  ativado_em: z.date().nullable(),
  ultimo_passo: z.bigint().nullable(),
  quantidade: z.number().int(),
});

/**
 * `usuarios_segundo_fator` (S2.4a, D36). Só o próprio usuário (`comUsuario`) e o sistema leem e
 * gravam (RLS). As escritas que dependem do estado lido trazem a condição no WHERE e devolvem se
 * gravaram: o service decide o que fazer quando uma corrida mudou a linha.
 */
export class SegundoFatorRepository {
  /** Lê e trava a linha (`FOR UPDATE`): confirmar, verificar e regenerar ficam em série por usuário. */
  async obterParaAlterar(tx: Tx, usuarioId: string): Promise<CadastroDoSegundoFator | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT usuario_id, segredo_cifrado, ativado_em, ultimo_passo,
             cardinality(codigos_recuperacao_hash) AS quantidade
        FROM usuarios_segundo_fator WHERE usuario_id = ${usuarioId}::uuid FOR UPDATE`;
    return SegundoFatorRepository.cadastroDe(linhas);
  }

  async obter(tx: Tx, usuarioId: string): Promise<CadastroDoSegundoFator | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT usuario_id, segredo_cifrado, ativado_em, ultimo_passo,
             cardinality(codigos_recuperacao_hash) AS quantidade
        FROM usuarios_segundo_fator WHERE usuario_id = ${usuarioId}::uuid`;
    return SegundoFatorRepository.cadastroDe(linhas);
  }

  /**
   * Grava o segredo pendente: cria a linha ou substitui o segredo de um cadastro ainda pendente
   * (zera os códigos). Cadastro já ativo não muda: devolve `false`.
   */
  async gravarPendente(tx: Tx, pendente: SegredoPendente): Promise<boolean> {
    const gravadas = await tx.$executeRaw`
      INSERT INTO usuarios_segundo_fator (usuario_id, segredo_cifrado)
      VALUES (${pendente.usuarioId}::uuid, ${pendente.segredoCifrado})
      ON CONFLICT (usuario_id) DO UPDATE
         SET segredo_cifrado = EXCLUDED.segredo_cifrado,
             codigos_recuperacao_hash = ARRAY[]::text[],
             versao = usuarios_segundo_fator.versao + 1,
             updated_at = now()
       WHERE usuarios_segundo_fator.ativado_em IS NULL`;
    return gravadas === 1;
  }

  /** Ativa o cadastro pendente com o passo aceito e os hashes dos códigos de recuperação. */
  async ativar(tx: Tx, ativacao: Ativacao): Promise<boolean> {
    const { count } = await tx.usuarioSegundoFator.updateMany({
      where: { usuarioId: ativacao.usuarioId, ativadoEm: null },
      data: {
        ativadoEm: new Date(),
        ultimoPasso: BigInt(ativacao.passo),
        codigosRecuperacaoHash: [...ativacao.codigosHash],
        versao: { increment: 1 },
      },
    });
    return count === 1;
  }

  /** Anti-replay: grava o passo só se for maior que o último aceito (e o cadastro estiver ativo). */
  async registrarPasso(tx: Tx, aceito: PassoAceito): Promise<boolean> {
    const passo = BigInt(aceito.passo);
    const { count } = await tx.usuarioSegundoFator.updateMany({
      where: {
        usuarioId: aceito.usuarioId,
        ativadoEm: { not: null },
        OR: [{ ultimoPasso: null }, { ultimoPasso: { lt: passo } }],
      },
      data: { ultimoPasso: passo, versao: { increment: 1 } },
    });
    return count === 1;
  }

  /** Consome um código de recuperação de forma atômica: `false` se o hash não estava na lista. */
  async consumirCodigo(tx: Tx, usuarioId: string, hash: string): Promise<boolean> {
    const gravadas = await tx.$executeRaw`
      UPDATE usuarios_segundo_fator
         SET codigos_recuperacao_hash = array_remove(codigos_recuperacao_hash, ${hash}),
             versao = versao + 1, updated_at = now()
       WHERE usuario_id = ${usuarioId}::uuid AND ativado_em IS NOT NULL
         AND ${hash} = ANY(codigos_recuperacao_hash)`;
    return gravadas === 1;
  }

  async substituirCodigos(tx: Tx, novos: CodigosNovos): Promise<void> {
    await tx.usuarioSegundoFator.updateMany({
      where: { usuarioId: novos.usuarioId, ativadoEm: { not: null } },
      data: { codigosRecuperacaoHash: [...novos.codigosHash], versao: { increment: 1 } },
    });
  }

  /**
   * Recadastro pelo operador (`comSistema`, script de reset): segredo novo, cadastro de volta a
   * pendente e sem códigos. O `ultimo_passo` fica: o trigger não deixa o passo voltar (o passo é do
   * relógio, não do segredo).
   */
  async resetar(tx: Tx, pendente: SegredoPendente): Promise<boolean> {
    const { count } = await tx.usuarioSegundoFator.updateMany({
      where: { usuarioId: pendente.usuarioId },
      data: {
        segredoCifrado: pendente.segredoCifrado,
        ativadoEm: null,
        codigosRecuperacaoHash: [],
        versao: { increment: 1 },
      },
    });
    return count === 1;
  }

  private static cadastroDe(linhas: readonly unknown[]): CadastroDoSegundoFator | null {
    if (linhas.length === 0) return null;
    const linha = LinhaCadastro.parse(linhas[0]);
    return {
      usuarioId: linha.usuario_id,
      segredoCifrado: linha.segredo_cifrado,
      ativadoEm: linha.ativado_em,
      ultimoPasso: linha.ultimo_passo === null ? null : Number(linha.ultimo_passo),
      quantidadeDeCodigos: linha.quantidade,
    };
  }
}
