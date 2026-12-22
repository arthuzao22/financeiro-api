import { z } from 'zod';
import type { DecisaoRegistrada } from '../../../domain/aprovacoes/solicitacao-em-decisao.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ChaveDaSolicitacao, IdsNaEmpresa } from './solicitacoes.repository.js';

export interface NovaDecisao extends DecisaoRegistrada {
  readonly id: string;
  readonly solicitacao: ChaveDaSolicitacao;
  /** Aparada; `null` só na aprovação (`aprovacao_decisoes_justificativa_ck`). */
  readonly justificativa: string | null;
}

const LinhasDaDecisao = z.array(
  z.object({
    solicitacao_id: z.uuid(),
    nivel: z.number().int(),
    usuario_id: z.uuid(),
    decisao: z.enum(['aprovar', 'rejeitar']),
  }),
);

export interface DecisaoDaSolicitacao extends DecisaoRegistrada {
  readonly solicitacaoId: string;
}

/** Decisões das solicitações da empresa ativa (`comTenant`). Imutáveis: só SELECT e INSERT. */
export class DecisoesRepository {
  /** Chame com as solicitações já travadas, em outro comando: a leitura vê a última decisão gravada. */
  async listar(tx: Tx, { organizacaoId, ids }: IdsNaEmpresa): Promise<DecisaoDaSolicitacao[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT solicitacao_id, nivel, usuario_id, decisao FROM aprovacao_decisoes
       WHERE organizacao_id = ${organizacaoId}::uuid AND solicitacao_id = ANY(${[...ids]}::uuid[])
       ORDER BY created_at, id`;
    return LinhasDaDecisao.parse(linhas).map((linha) => ({
      solicitacaoId: linha.solicitacao_id,
      nivel: linha.nivel,
      usuarioId: linha.usuario_id,
      decisao: linha.decisao,
    }));
  }

  /**
   * Antes de a solicitação mudar: o gatilho exige solicitação e título ainda em aprovação e confere de
   * novo a segregação. A recusa dele (42501) e a do único por pessoa (23505) são defeito nosso: 500.
   */
  async inserir(tx: Tx, { id, solicitacao, ...nova }: NovaDecisao): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO aprovacao_decisoes (id, organizacao_id, solicitacao_id, nivel, usuario_id, decisao,
                                      justificativa)
      VALUES (${id}::uuid, ${solicitacao.organizacaoId}::uuid, ${solicitacao.id}::uuid, ${nova.nivel},
              ${nova.usuarioId}::uuid, ${nova.decisao}, ${nova.justificativa})`;
  }
}
