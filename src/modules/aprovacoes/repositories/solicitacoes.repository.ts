import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

/** O título dono da solicitação, na empresa ativa. */
export interface TituloDaSolicitacao {
  readonly organizacaoId: string;
  readonly tituloId: string;
}

/** A solicitação pendente travada, na versão lida na trava. */
export interface SolicitacaoTravada {
  readonly id: string;
  readonly versao: number;
}

const LinhasTravadas = z.array(z.object({ id: z.uuid(), versao: z.number().int() }));

/** Solicitações de aprovação da empresa ativa (`comTenant`). Sem DELETE; o status só pelo executor. */
export class SolicitacoesRepository {
  /**
   * A pendente do título, `FOR NO KEY UPDATE`, ou `null`. No máximo uma
   * (`solicitacoes_aprovacao_pendente_uk`, o índice que esta consulta usa). Chame com o título já
   * travado: é a última trava da ordem título → parcelas → solicitação.
   * `FOR UPDATE` esperaria a FK de uma decisão em curso, que espera o título: travamento mútuo.
   */
  async travarPendente(tx: Tx, titulo: TituloDaSolicitacao): Promise<SolicitacaoTravada | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, versao FROM solicitacoes_aprovacao
       WHERE organizacao_id = ${titulo.organizacaoId}::uuid AND titulo_id = ${titulo.tituloId}::uuid
         AND status = 'pendente'
         FOR NO KEY UPDATE`;
    return LinhasTravadas.parse(linhas)[0] ?? null;
  }
}
