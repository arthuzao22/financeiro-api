import type { LinhaDoModelo } from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';

/** As linhas do modelo que vão para uma empresa. */
export interface CopiaDeLinhas {
  readonly organizacaoId: string;
  readonly linhas: readonly LinhaDoModelo[];
}

/**
 * `linhas_dre` da empresa (estrutura da DRE). Toda consulta filtra por `organizacao_id`, também
 * em `comAdmin`/`comSistema`, em que o RLS deixa ver todas as empresas.
 */
export class LinhasDreRepository {
  async existeAlguma(tx: Tx, organizacaoId: string): Promise<boolean> {
    const linha = await tx.linhaDre.findFirst({ where: { organizacaoId }, select: { id: true } });
    return linha !== null;
  }

  /**
   * Insere as linhas com ids novos (sem upsert: a unicidade da ordem é adiável) e devolve o id de
   * cada uma pelo código.
   */
  async criarCopia(tx: Tx, copia: CopiaDeLinhas): Promise<ReadonlyMap<string, string>> {
    const data = copia.linhas.map((linha) => ({
      id: novoUuidV7(),
      organizacaoId: copia.organizacaoId,
      codigo: linha.codigo,
      nome: linha.nome,
      ordem: linha.ordem,
      tipo: linha.tipo,
      sinal: linha.sinal,
    }));
    await tx.linhaDre.createMany({ data });
    return new Map(data.map((linha) => [linha.codigo, linha.id]));
  }
}
