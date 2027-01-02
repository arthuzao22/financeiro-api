import { z } from 'zod';
import type { AssinaturaCandidata } from '../../../domain/assinaturas/resolvedor-de-assinatura.js';
import { Vigencia } from '../../../domain/assinaturas/vigencia.js';
import type { Tx } from '../../../infra/db/banco.js';

/** Uma assinatura que pode cobrir a empresa, com os módulos do plano e os extras. */
export interface CandidataDaEmpresa extends AssinaturaCandidata {
  readonly organizacaoId: string;
  /** Fuso da empresa, para o "hoje" da vigência. */
  readonly fuso: string;
  readonly modulos: readonly string[];
}

const Linhas = z.array(
  z.object({
    organizacaoId: z.uuid(),
    fuso: z.string(),
    titular: z.enum(['empresa', 'grupo']),
    de: z.string(),
    ate: z.string().nullable(),
    modulos: z.array(z.string()),
  }),
);

/**
 * O mesmo que `AssinaturasDaEmpresaRepository.lerCobertura`, para várias empresas e onde não há empresa ativa
 * (`comAdmin`, `comSistema`; `app_grupo_da_org()` não serve): o grupo **ativo** sai do JOIN. O corte por data
 * só limita as linhas; quem decide a vigência é o `ResolvedorDeAssinatura`.
 */
export class CoberturasDasEmpresasRepository {
  /** Empresa sem candidata não aparece. */
  async ler(tx: Tx, organizacaoIds: readonly string[]): Promise<CandidataDaEmpresa[]> {
    const linhas = Linhas.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT o.id AS "organizacaoId", o.fuso,
               CASE WHEN a.grupo_id IS NULL THEN 'empresa' ELSE 'grupo' END AS titular,
               to_char(a.vigente_de, 'YYYY-MM-DD') AS de, to_char(a.vigente_ate, 'YYYY-MM-DD') AS ate,
               COALESCE(a.modulos_extra, '{}'::text[])
                 || ARRAY(SELECT pm.modulo FROM plano_modulos pm WHERE pm.plano_id = a.plano_id) AS modulos
          FROM organizacoes o
          LEFT JOIN grupos_economicos g ON g.id = o.grupo_id AND g.status = 'ativo'
          JOIN assinaturas_plataforma a ON a.organizacao_id = o.id OR a.grupo_id = g.id
         WHERE o.id = ANY(${[...organizacaoIds]}::uuid[])
           AND a.vigente_de <= (now() AT TIME ZONE 'UTC')::date + 1
           AND (a.vigente_ate IS NULL OR a.vigente_ate >= (now() AT TIME ZONE 'UTC')::date - 1)`,
    );
    return linhas.map(({ de, ate, ...linha }) => ({ ...linha, vigencia: Vigencia.deTextos(de, ate) }));
  }
}
