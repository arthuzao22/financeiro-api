import { z } from 'zod';
import type { ValorComVigencia } from '../../../domain/recorrencias/valor-vigente.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';

export interface ValorDaRecorrencia extends ValorComVigencia {
  readonly id: string;
  readonly recorrenciaId: string;
}

export interface NovoValor extends ValorDaRecorrencia {
  readonly organizacaoId: string;
  readonly criadoPor: string;
}

const LinhasDoValor = z.array(
  z.object({ id: z.uuid(), recorrencia_id: z.uuid(), valor: z.string(), vigente_desde: z.string() }),
);

/** O histórico de valor das recorrências. */
export class RecorrenciaValoresRepository {
  /** `criado_por` é o usuário do contexto (RLS). */
  async inserir(tx: Tx, novo: NovoValor): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO recorrencia_valores (id, organizacao_id, recorrencia_id, valor, vigente_desde, criado_por)
      VALUES (${novo.id}::uuid, ${novo.organizacaoId}::uuid, ${novo.recorrenciaId}::uuid,
              ${novo.valor.paraDecimal()}::numeric, ${novo.vigenteDesde.paraTexto()}::date,
              ${novo.criadoPor}::uuid)`;
  }

  /** Os valores de todas as pedidas, por vigência dentro de cada uma. */
  async das(tx: Tx, organizacaoId: string, recorrenciaIds: readonly string[]): Promise<ValorDaRecorrencia[]> {
    if (recorrenciaIds.length === 0) return [];
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, recorrencia_id, valor::text AS valor, vigente_desde::text AS vigente_desde
        FROM recorrencia_valores
       WHERE organizacao_id = ${organizacaoId}::uuid AND recorrencia_id = ANY(${[...recorrenciaIds]}::uuid[])
       ORDER BY recorrencia_id, vigente_desde`;
    return LinhasDoValor.parse(linhas).map((linha) => ({
      id: linha.id,
      recorrenciaId: linha.recorrencia_id,
      valor: Dinheiro.deTexto(linha.valor),
      vigenteDesde: DataDeNegocio.deTexto(linha.vigente_desde),
    }));
  }
}
