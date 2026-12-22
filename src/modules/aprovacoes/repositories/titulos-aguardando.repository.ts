import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';

/** De quem a ação da plataforma pode tirar o módulo: uma empresa, as do grupo ou as cobertas pelo plano. */
export interface EscopoDaRetirada {
  readonly tipo: 'empresa' | 'grupo' | 'plano';
  readonly id: string;
}

/** Quantos títulos da empresa aguardam aprovação (sempre 1 ou mais). */
export interface EmpresaComPendentes {
  readonly organizacaoId: string;
  readonly titulos: number;
}

const Linhas = z.array(z.object({ organizacaoId: z.uuid(), titulos: z.number().int().positive() }));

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
 * Títulos em `aguardando_aprovacao` de várias empresas, em `comAdmin` (`titulos_tipo_status_ix`). Mesma
 * condição de `AprovacoesPendentesRepository` (uma empresa): mudou uma, mude a outra.
 */
export class TitulosAguardandoRepository {
  /** Só leitura, sem travar título (ver `TravaDoModuloRepository.comExclusiva`). As de mais títulos primeiro. */
  async contar(tx: Tx, escopo: EscopoDaRetirada): Promise<EmpresaComPendentes[]> {
    return Linhas.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT t.organizacao_id AS "organizacaoId", count(*)::int AS titulos
          FROM titulos t
         WHERE t.organizacao_id IN (${EMPRESAS_DO[escopo.tipo](escopo.id)})
           AND t.tipo = 'pagar' AND t.status = 'aguardando_aprovacao'
         GROUP BY t.organizacao_id
         ORDER BY titulos DESC, t.organizacao_id`,
    );
  }
}
