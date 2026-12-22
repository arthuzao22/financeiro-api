import { z } from 'zod';
import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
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

/** Por que a solicitação abre (`solicitacoes_aprovacao_motivo_ck`); o banco confere com o histórico. */
export type MotivoDaAbertura = 'criacao' | 'alteracao' | 'reenvio' | 'reaplicacao';

/** O `regra_snapshot` (jsonb). */
export type RetratoDaSolicitacao = Readonly<Record<string, DadoAuditado>>;

export interface NovaSolicitacao extends TituloDaSolicitacao {
  readonly id: string;
  readonly regraId: string;
  readonly retrato: RetratoDaSolicitacao;
  readonly motivo: MotivoDaAbertura;
}

const LinhasInseridas = z.array(z.object({ numero: z.number().int() }));
const LinhasTravadas = z.array(z.object({ id: z.uuid(), versao: z.number().int() }));

/** Solicitações de aprovação da empresa ativa (`comTenant`). Sem DELETE; o status só pelo executor. */
export class SolicitacoesRepository {
  /**
   * Nasce `pendente` no 1º nível, com o número seguinte ao da última do título; devolve o número. O
   * banco confere o número, o motivo e se o retrato é o da regra viva. Chame com o título travado (ou
   * recém-inserido) e a regra travada.
   */
  async inserir(tx: Tx, nova: NovaSolicitacao): Promise<number> {
    const { organizacaoId, tituloId } = nova;
    const linhas = await tx.$queryRaw<unknown[]>`
      INSERT INTO solicitacoes_aprovacao (id, organizacao_id, titulo_id, numero, regra_id, regra_snapshot,
                                          motivo, nivel_atual, status)
      VALUES (${nova.id}::uuid, ${organizacaoId}::uuid, ${tituloId}::uuid,
              (SELECT coalesce(max(s.numero), 0) + 1 FROM solicitacoes_aprovacao s
                WHERE s.organizacao_id = ${organizacaoId}::uuid AND s.titulo_id = ${tituloId}::uuid),
              ${nova.regraId}::uuid, ${JSON.stringify(nova.retrato)}::jsonb, ${nova.motivo}, 1, 'pendente')
      RETURNING numero`;
    const [inserida] = LinhasInseridas.parse(linhas);
    if (inserida === undefined) throw new Error('Solicitação de aprovação não gravada.');
    return inserida.numero;
  }

  /**
   * Confere agora (não no COMMIT) se o status do título combina com a última solicitação: a recusa
   * sai aqui, no comando, com a mensagem do gatilho. Depois da última escrita nos dois: daqui ao fim da
   * transação a conferência passa a ser por comando.
   */
  async conferirCoerencia(tx: Tx): Promise<void> {
    await tx.$executeRaw`
      SET CONSTRAINTS titulos_aprovacao_coerente, solicitacoes_aprovacao_coerente IMMEDIATE`;
  }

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
