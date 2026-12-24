import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';

/** De quem a ação da plataforma pode tirar o módulo: uma empresa, as do grupo ou as cobertas pelo plano. */
export interface EscopoDaRetirada {
  readonly tipo: 'empresa' | 'grupo' | 'plano';
  readonly id: string;
}

/** O que a empresa tem pendente de aprovação. */
export interface EmpresaComPendentes {
  readonly organizacaoId: string;
  /** Títulos distintos com alguma solicitação pendente (sempre 1 ou mais). */
  readonly titulos: number;
  /** Pedidos de excesso de multa e juros pendentes, um por parcela. */
  readonly excessos: number;
}

const Linhas = z.array(
  z.object({
    organizacaoId: z.uuid(),
    titulos: z.number().int().positive(),
    excessos: z.number().int().nonnegative(),
  }),
);

/** As empresas de cada escopo. No plano, sem olhar a vigência: quem a decide é o domínio. */
const EMPRESAS_DO: Readonly<Record<EscopoDaRetirada['tipo'], (id: string) => Prisma.Sql>> = {
  empresa: (id) => Prisma.sql`SELECT ${id}::uuid`,
  grupo: (id) => Prisma.sql`SELECT id FROM organizacoes WHERE grupo_id = ${id}::uuid`,
  plano: (id) => Prisma.sql`
    SELECT organizacao_id FROM assinaturas_plataforma
     WHERE plano_id = ${id}::uuid AND organizacao_id IS NOT NULL
    UNION
    SELECT o.id FROM assinaturas_plataforma a JOIN organizacoes o ON o.grupo_id = a.grupo_id
     WHERE a.plano_id = ${id}::uuid`,
};

/**
 * Títulos com solicitação pendente, a deles ou a de excesso de uma parcela, de várias empresas, em
 * `comAdmin` (`solicitacoes_aprovacao_pendentes_ix`). Mesma condição de `AprovacoesPendentesRepository`
 * (uma empresa): mudou uma, mude a outra.
 */
export class TitulosAguardandoRepository {
  /** Só leitura, sem travar título (ver `TravaDoModuloRepository.comExclusiva`). As de mais títulos primeiro. */
  async contar(tx: Tx, escopo: EscopoDaRetirada): Promise<EmpresaComPendentes[]> {
    return Linhas.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT s.organizacao_id AS "organizacaoId", count(DISTINCT s.titulo_id)::int AS titulos,
               count(s.parcela_id)::int AS excessos
          FROM solicitacoes_aprovacao s
         WHERE s.organizacao_id IN (${EMPRESAS_DO[escopo.tipo](escopo.id)})
           AND s.status = 'pendente'
         GROUP BY s.organizacao_id
         ORDER BY titulos DESC, s.organizacao_id`,
    );
  }
}
