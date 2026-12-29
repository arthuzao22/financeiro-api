import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';
import type { ChaveDaImportacao } from './importacoes.repository.js';

/** Uma importação que ficou com lançamento de fora depois que outra foi desfeita. */
export interface ImportacaoAReimportar {
  readonly importacaoId: string;
  readonly arquivoId: string;
  readonly linhas: number;
}

const Contagem = z.tuple([z.object({ quantas: z.number().int() })]);
const LinhasAReimportar = z.array(
  z.object({ importacao_id: z.uuid(), arquivo_id: z.uuid(), linhas: z.number().int() }),
);

/** O que uma importação `desfeita` deixou para trás. */
export class LinhasDesfeitasRepository {
  async contar(tx: Tx, { id, organizacaoId }: ChaveDaImportacao): Promise<number> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT count(*)::int AS quantas FROM extrato_linhas e
       WHERE e.organizacao_id = ${organizacaoId}::uuid AND e.importacao_id = ${id}::uuid
         AND e.anulada_em IS NOT NULL`;
    return Contagem.parse(linhas)[0].quantas;
  }

  /**
   * As importações ainda confirmadas da mesma conta com linha que não entrou por causa de uma das desfeitas
   * (D97): a já importada que era uma delas (mesma data e valor, e mesmo código do banco ou mesma impressão
   * digital e ocorrência); e, nas confirmadas depois, a possível duplicada recusada com a data e o valor de
   * uma delas. Esta pode ser aviso a mais, que não causa dano.
   *
   * A linha que entrou no extrato é achada só pelo `id`, com a empresa conferida fora da busca: com a empresa
   * no WHERE e a estatística de antes de a conta encher, o banco lia a empresa inteira a cada linha (200.000
   * linhas na conta e 10.000 recusadas: mais de 40 s; assim, menos de 1 s).
   */
  async aReimportar(tx: Tx, { id, organizacaoId }: ChaveDaImportacao): Promise<ImportacaoAReimportar[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      WITH anuladas AS MATERIALIZED (
        SELECT e.data, e.valor, e.fitid, e.impressao_digital, e.ocorrencia FROM extrato_linhas e
         WHERE e.organizacao_id = ${organizacaoId}::uuid AND e.importacao_id = ${id}::uuid)
      SELECT i.id AS importacao_id, i.arquivo_id, r.linhas
        FROM importacoes_extrato d
        JOIN importacoes_extrato i ON i.organizacao_id = d.organizacao_id AND i.conta_id = d.conta_id
         AND i.status = 'confirmada'
        JOIN LATERAL (
          SELECT count(*)::int AS linhas FROM importacao_linhas l
           WHERE l.organizacao_id = i.organizacao_id AND l.importacao_id = i.id
             AND ((l.situacao = 'ja_importada'
                   AND ((l.fitid IS NOT NULL AND (l.data, l.valor, l.fitid) IN (
                           SELECT a.data, a.valor, a.fitid FROM anuladas a WHERE a.fitid IS NOT NULL))
                        OR (l.data, l.valor, l.impressao_digital, l.ocorrencia) IN (
                           SELECT a.data, a.valor, a.impressao_digital, a.ocorrencia FROM anuladas a)))
                  OR (l.situacao = 'possivel_duplicada' AND i.confirmada_em > d.confirmada_em
                      AND (l.data, l.valor) IN (SELECT a.data, a.valor FROM anuladas a)
                      AND (SELECT e.organizacao_id FROM extrato_linhas e WHERE e.id = l.id)
                          IS DISTINCT FROM l.organizacao_id))) r ON r.linhas > 0
       WHERE d.organizacao_id = ${organizacaoId}::uuid AND d.id = ${id}::uuid
       ORDER BY i.confirmada_em, i.id`;
    return LinhasAReimportar.parse(linhas).map((linha) => ({
      importacaoId: linha.importacao_id,
      arquivoId: linha.arquivo_id,
      linhas: linha.linhas,
    }));
  }
}
