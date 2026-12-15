import { z } from 'zod';
import { ehContratavel, type Modulo } from '../../../domain/permissoes/modulos.js';
import { ModulosDoPlano } from '../../../domain/planos/modulos-do-plano.js';
import { Dinheiro, FORMATO_DINHEIRO } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';

/** Um plano da plataforma com os módulos dele. */
export interface DadosDoPlano {
  readonly id: string;
  readonly codigo: string;
  readonly nome: string;
  readonly mensalidade: Dinheiro;
  readonly ativo: boolean;
  readonly modulos: ModulosDoPlano;
  readonly versao: number;
  readonly criadoEm: Date;
  readonly atualizadoEm: Date;
}

export interface FiltroDePlanos {
  readonly ativo?: boolean | undefined;
}

export interface NovoPlano {
  readonly id: string;
  readonly codigo: string;
  readonly nome: string;
  readonly mensalidade: Dinheiro;
  readonly modulos: readonly Modulo[];
}

/** Colunas que o PATCH muda, com a versão lida (trava otimista). */
export interface AlteracaoDoPlano {
  readonly id: string;
  readonly versao: number;
  readonly nome: string;
  readonly mensalidade: Dinheiro;
  readonly ativo: boolean;
}

export interface TrocaDeModulos {
  readonly planoId: string;
  readonly retirar: readonly Modulo[];
  readonly incluir: readonly Modulo[];
}

const LinhaDoPlano = z.object({
  id: z.uuid(),
  codigo: z.string(),
  nome: z.string(),
  mensalidade: z.string().regex(FORMATO_DINHEIRO),
  ativo: z.boolean(),
  modulos: z.array(z.string()),
  versao: z.number().int(),
  criado_em: z.date(),
  atualizado_em: z.date(),
});

const LinhasDoPlano = z.array(LinhaDoPlano);
const LinhasContagem = z.array(z.object({ total: z.number().int() }));

const SELECT_PLANO = Prisma.sql`
  SELECT p.id, p.codigo, p.nome, p.mensalidade::text AS mensalidade, p.ativo, p.versao,
         p.created_at AS criado_em, p.updated_at AS atualizado_em,
         ARRAY(SELECT pm.modulo FROM plano_modulos pm WHERE pm.plano_id = p.id) AS modulos
    FROM planos p`;

/**
 * Só os contratáveis: o CHECK do banco aceita qualquer código do catálogo, mas um sempre ativo
 * gravado num plano não muda nada (a empresa já o tem) e não sai no DTO nem conta na diferença.
 */
function deLinha(linha: z.infer<typeof LinhaDoPlano>): DadosDoPlano {
  return {
    id: linha.id,
    codigo: linha.codigo,
    nome: linha.nome,
    mensalidade: Dinheiro.deTexto(linha.mensalidade),
    ativo: linha.ativo,
    modulos: ModulosDoPlano.de(linha.modulos.filter(ehContratavel)),
    versao: linha.versao,
    criadoEm: linha.criado_em,
    atualizadoEm: linha.atualizado_em,
  };
}

function filtroAtivo(ativo: boolean | undefined): Prisma.Sql {
  return ativo === undefined ? Prisma.empty : Prisma.sql`WHERE p.ativo = ${ativo}`;
}

/**
 * `planos` e `plano_modulos`, sempre em `comAdmin` (o RLS só deixa a plataforma gravar; o GRANT
 * só deixa mudar nome, mensalidade, ativo, versao e updated_at). Inserção sem RETURNING.
 */
export class PlanosRepository {
  async listar(tx: Tx, filtro: FiltroDePlanos): Promise<DadosDoPlano[]> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_PLANO} ${filtroAtivo(filtro.ativo)}
      ORDER BY p.codigo`;
    return LinhasDoPlano.parse(linhas).map(deLinha);
  }

  async obter(tx: Tx, id: string): Promise<DadosDoPlano | null> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_PLANO} WHERE p.id = ${id}::uuid`;
    const [linha] = LinhasDoPlano.parse(linhas);
    return linha === undefined ? null : deLinha(linha);
  }

  /** `false` se o código já existe (ON CONFLICT DO NOTHING em `planos_codigo_uk`). */
  async criar(tx: Tx, novo: NovoPlano): Promise<boolean> {
    const { id, codigo, nome, mensalidade } = novo;
    const { count } = await tx.plano.createMany({
      data: [{ id, codigo, nome, mensalidade: mensalidade.paraDecimal() }],
      skipDuplicates: true,
    });
    if (count === 0) return false;
    await this.incluirModulos(tx, id, novo.modulos);
    return true;
  }

  /** `false` se a linha não está mais na versão lida (outra requisição alterou). */
  async alterar(tx: Tx, alteracao: AlteracaoDoPlano): Promise<boolean> {
    const { id, versao, nome, mensalidade, ativo } = alteracao;
    const alteradas = await tx.$executeRaw`
      UPDATE planos
         SET nome = ${nome}, mensalidade = ${mensalidade.paraDecimal()}::numeric, ativo = ${ativo},
             versao = versao + 1, updated_at = now()
       WHERE id = ${id}::uuid AND versao = ${versao}`;
    return alteradas === 1;
  }

  /** Retira e inclui módulos (na transação do UPDATE do plano, que já travou a linha). */
  async trocarModulos(tx: Tx, troca: TrocaDeModulos): Promise<void> {
    if (troca.retirar.length > 0) {
      await tx.planoModulo.deleteMany({
        where: { planoId: troca.planoId, modulo: { in: [...troca.retirar] } },
      });
    }
    await this.incluirModulos(tx, troca.planoId, troca.incluir);
  }

  /**
   * Assinaturas do plano vigentes hoje. Cada titular tem o seu fuso: o corte usa a data UTC com
   * um dia de folga para os dois lados (conta a mais, nunca a menos: na dúvida, pede confirmação).
   */
  async contarAssinaturasVigentes(tx: Tx, planoId: string): Promise<number> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT count(*)::int AS total
        FROM assinaturas_plataforma a
       WHERE a.plano_id = ${planoId}::uuid
         AND a.vigente_de <= (now() AT TIME ZONE 'UTC')::date + 1
         AND (a.vigente_ate IS NULL OR a.vigente_ate >= (now() AT TIME ZONE 'UTC')::date - 1)`;
    const [linha] = LinhasContagem.parse(linhas);
    return linha?.total ?? 0;
  }

  private async incluirModulos(tx: Tx, planoId: string, modulos: readonly Modulo[]): Promise<void> {
    if (modulos.length === 0) return;
    await tx.planoModulo.createMany({ data: modulos.map((modulo) => ({ planoId, modulo })) });
  }
}
