import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

const SELECAO = {
  id: true,
  organizacaoId: true,
  chaveStorage: true,
  mime: true,
  tamanhoBytes: true,
  categoria: true,
  enviadoPor: true,
  confirmadoEm: true,
  createdAt: true,
} as const;

export interface ArquivoGravado {
  readonly id: string;
  readonly organizacaoId: string;
  readonly chaveStorage: string;
  readonly mime: string;
  readonly tamanhoBytes: bigint;
  readonly categoria: string;
  readonly enviadoPor: string | null;
  readonly confirmadoEm: Date | null;
  readonly createdAt: Date;
}

export interface NovoArquivo {
  readonly id: string;
  readonly organizacaoId: string;
  readonly chaveStorage: string;
  readonly mime: string;
  readonly tamanhoBytes: number;
  readonly categoria: string;
  readonly enviadoPor: string;
}

/** Um arquivo da empresa: o id da URL e a empresa da sessão (o RLS confere de novo). */
export interface AlvoDoArquivo {
  readonly id: string;
  readonly organizacaoId: string;
}

/** Linhas do `UPDATE ... RETURNING` (SQL cru: o tipo do `$queryRaw` não é conferido). */
const LinhasConfirmadas = z.array(z.object({ id: z.uuid() }));

/**
 * `arquivos`: o registro nasce no pedido de envio (`confirmado_em` nulo = pendente) e é confirmado
 * depois que o storage recebeu. O GRANT só deixa mudar `sha256` e `confirmado_em`; o trigger
 * `arquivos_proteger` recusa regravar.
 */
export class ArquivosRepository {
  async criar(tx: Tx, arquivo: NovoArquivo): Promise<ArquivoGravado> {
    return tx.arquivo.create({
      data: { ...arquivo, tamanhoBytes: BigInt(arquivo.tamanhoBytes) },
      select: SELECAO,
    });
  }

  async obter(tx: Tx, alvo: AlvoDoArquivo): Promise<ArquivoGravado | null> {
    return tx.arquivo.findFirst({ where: alvo, select: SELECAO });
  }

  /**
   * `confirmado_em = now()` só no pendente. Devolve false se outro pedido confirmou antes (o
   * `WHERE confirmado_em IS NULL` evita o 42501 do trigger e a corrida).
   */
  async confirmar(tx: Tx, alvo: AlvoDoArquivo): Promise<boolean> {
    const linhas = LinhasConfirmadas.parse(
      await tx.$queryRaw<unknown[]>`
        UPDATE arquivos SET confirmado_em = now()
         WHERE id = ${alvo.id}::uuid
           AND organizacao_id = ${alvo.organizacaoId}::uuid
           AND confirmado_em IS NULL
        RETURNING id`,
    );
    return linhas.length > 0;
  }
}
