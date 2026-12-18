import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

/** Situação de uma referência do título (pessoa, centro, conta). */
export interface SituacaoDaReferencia {
  readonly id: string;
  readonly ativo: boolean;
}

export interface SituacaoDaCategoria extends SituacaoDaReferencia {
  readonly analitica: boolean;
  readonly natureza: string;
}

export interface BuscaDeReferencias {
  readonly organizacaoId: string;
  readonly ids: readonly string[];
}

const LinhasDaReferencia = z.array(z.object({ id: z.uuid(), ativo: z.boolean() }));
const LinhasDaCategoria = z.array(
  z.object({ id: z.uuid(), ativo: z.boolean(), analitica: z.boolean(), natureza: z.string() }),
);

/**
 * Pessoa, categorias, centros de custo e conta prevista do título, lidos e travados na transação
 * da criação (D52 j) ou da edição (D54 h: a pessoa final e o que entra de novo; depois do título e das
 * parcelas), sempre filtrados pela empresa (o RLS esconde as de outra). Ordem das travas: pessoa
 * (FOR NO KEY UPDATE: fila das criações e edições da mesma pessoa), categorias, centros e conta
 * (FOR SHARE, por id): ninguém desativa a referência no meio da gravação.
 */
export class ReferenciasDoTituloRepository {
  async travarPessoa(tx: Tx, organizacaoId: string, id: string): Promise<SituacaoDaReferencia | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, ativo FROM pessoas
       WHERE organizacao_id = ${organizacaoId}::uuid AND id = ${id}::uuid
         FOR NO KEY UPDATE`;
    return LinhasDaReferencia.parse(linhas)[0] ?? null;
  }

  async categorias(tx: Tx, busca: BuscaDeReferencias): Promise<SituacaoDaCategoria[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, ativo, analitica, natureza FROM categorias
       WHERE organizacao_id = ${busca.organizacaoId}::uuid AND id = ANY(${[...busca.ids]}::uuid[])
       ORDER BY id
         FOR SHARE`;
    return LinhasDaCategoria.parse(linhas);
  }

  async centros(tx: Tx, busca: BuscaDeReferencias): Promise<SituacaoDaReferencia[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, ativo FROM centros_custo
       WHERE organizacao_id = ${busca.organizacaoId}::uuid AND id = ANY(${[...busca.ids]}::uuid[])
       ORDER BY id
         FOR SHARE`;
    return LinhasDaReferencia.parse(linhas);
  }

  async conta(tx: Tx, organizacaoId: string, id: string): Promise<SituacaoDaReferencia | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, ativo FROM contas_financeiras
       WHERE organizacao_id = ${organizacaoId}::uuid AND id = ${id}::uuid
         FOR SHARE`;
    return LinhasDaReferencia.parse(linhas)[0] ?? null;
  }
}
