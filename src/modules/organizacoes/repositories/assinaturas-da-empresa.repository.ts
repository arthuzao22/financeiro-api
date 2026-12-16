import { z } from 'zod';
import type { AssinaturaCandidata } from '../../../domain/assinaturas/resolvedor-de-assinatura.js';
import { Vigencia } from '../../../domain/assinaturas/vigencia.js';
import { Dinheiro, FORMATO_DINHEIRO } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';

/** Assinatura que pode cobrir a empresa, com os módulos do plano e os extras já somados. */
export interface AssinaturaComModulos extends AssinaturaCandidata {
  /** Códigos lidos do banco (plano + extras); o domínio descarta o que não é do catálogo. */
  readonly modulos: readonly string[];
  /** O plano e as condições (S2.6: `GET /organizacao/assinatura`). */
  readonly plano: { readonly id: string; readonly codigo: string; readonly nome: string };
  readonly mensalidade: Dinheiro;
  readonly diaVencimento: number;
}

/** O que a resolução precisa, lido numa consulta só. */
export interface CoberturaDaEmpresa {
  /** Fuso da empresa, para o "hoje" da vigência. */
  readonly fuso: string;
  readonly candidatas: readonly AssinaturaComModulos[];
}

/** Uma linha por candidata; sem nenhuma, uma linha só com o fuso (LEFT JOIN). */
const Linhas = z.array(
  z.object({
    fuso: z.string(),
    titular: z.enum(['empresa', 'grupo']).nullable(),
    vigente_de: z.string().nullable(),
    vigente_ate: z.string().nullable(),
    modulos: z.array(z.string()),
    plano_id: z.uuid().nullable(),
    plano_codigo: z.string().nullable(),
    plano_nome: z.string().nullable(),
    mensalidade: z.string().regex(FORMATO_DINHEIRO).nullable(),
    dia_vencimento: z.number().int().nullable(),
  }),
);

type Linha = z.infer<typeof Linhas>[number];

const Plano = z.object({ id: z.uuid(), codigo: z.string(), nome: z.string() });

/**
 * Assinaturas que podem cobrir a empresa ativa (RN-23), em `comTenant`: as dela e as do grupo
 * **ativo** dela (`app_grupo_da_org()`, a mesma regra do RLS de `assinaturas_plataforma`). Uma
 * consulta: empresa + assinaturas + módulos do plano. O corte por data no SQL só limita as linhas
 * (um dia de folga para os dois lados cobre qualquer fuso); quem decide a vigência no "hoje" da
 * empresa é o `ResolvedorDeAssinatura`.
 */
export class AssinaturasDaEmpresaRepository {
  async lerCobertura(tx: Tx, organizacaoId: string): Promise<CoberturaDaEmpresa | null> {
    const linhas = Linhas.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT o.fuso,
               CASE WHEN a.id IS NULL THEN NULL WHEN a.grupo_id IS NULL THEN 'empresa' ELSE 'grupo' END AS titular,
               to_char(a.vigente_de, 'YYYY-MM-DD') AS vigente_de,
               to_char(a.vigente_ate, 'YYYY-MM-DD') AS vigente_ate,
               COALESCE(a.modulos_extra, '{}'::text[])
                 || ARRAY(SELECT pm.modulo FROM plano_modulos pm WHERE pm.plano_id = a.plano_id) AS modulos,
               p.id AS plano_id, p.codigo AS plano_codigo, p.nome AS plano_nome,
               a.mensalidade::text AS mensalidade, a.dia_vencimento::int AS dia_vencimento
          FROM organizacoes o
          LEFT JOIN assinaturas_plataforma a
            ON (a.organizacao_id = o.id OR a.grupo_id = (SELECT app_grupo_da_org()))
           AND a.vigente_de <= (now() AT TIME ZONE 'UTC')::date + 1
           AND (a.vigente_ate IS NULL OR a.vigente_ate >= (now() AT TIME ZONE 'UTC')::date - 1)
          LEFT JOIN planos p ON p.id = a.plano_id
         WHERE o.id = ${organizacaoId}::uuid`,
    );
    const [primeira] = linhas;
    if (primeira === undefined) return null;
    return { fuso: primeira.fuso, candidatas: linhas.flatMap((linha) => this.candidata(linha)) };
  }

  private candidata(linha: Linha): AssinaturaComModulos[] {
    const { titular, vigente_de: de, vigente_ate: ate, modulos } = linha;
    const condicoes = this.condicoes(linha);
    if (titular === null || de === null || condicoes === null) return [];
    return [{ titular, vigencia: Vigencia.deTextos(de, ate), modulos, ...condicoes }];
  }

  /** Plano e condições da linha (nulos quando não há assinatura no LEFT JOIN). */
  private condicoes(
    linha: Linha,
  ): Pick<AssinaturaComModulos, 'plano' | 'mensalidade' | 'diaVencimento'> | null {
    const plano = Plano.safeParse({ id: linha.plano_id, codigo: linha.plano_codigo, nome: linha.plano_nome });
    if (!plano.success || linha.mensalidade === null || linha.dia_vencimento === null) return null;
    return {
      plano: plano.data,
      mensalidade: Dinheiro.deTexto(linha.mensalidade),
      diaVencimento: linha.dia_vencimento,
    };
  }
}
