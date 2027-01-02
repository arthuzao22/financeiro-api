import { z } from 'zod';
import type { ValorComVigencia } from '../../../domain/recorrencias/valor-vigente.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ChaveDaRecorrencia } from './recorrencias.repository.js';

export interface ValorDaRecorrencia extends ValorComVigencia {
  readonly id: string;
  readonly recorrenciaId: string;
}

export interface NovoValor extends ValorDaRecorrencia {
  readonly organizacaoId: string;
  readonly criadoPor: string;
}

export interface CorrecaoDoValor {
  readonly chave: ChaveDaRecorrencia;
  readonly valorId: string;
  readonly valor: Dinheiro;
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

  /** Só o valor: a vigência nunca muda. O banco recusa se algum título saiu a partir dela (D116 f). */
  async corrigir(tx: Tx, { chave, valorId, valor }: CorrecaoDoValor): Promise<boolean> {
    const corrigidos = await tx.$executeRaw`
      UPDATE recorrencia_valores SET valor = ${valor.paraDecimal()}::numeric
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND recorrencia_id = ${chave.id}::uuid
         AND id = ${valorId}::uuid`;
    return corrigidos === 1;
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
