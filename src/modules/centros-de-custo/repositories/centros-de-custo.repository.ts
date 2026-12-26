import { z } from 'zod';
import type { NoDoCentroDeCusto } from '../../../domain/centros-de-custo/no-do-centro-de-custo.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';

/** Chave da trava da árvore, a mesma do gatilho `centros_custo_conferir`. */
const TRAVA_DA_ARVORE = 'centros_custo';

/** Colunas que a empresa edita (o pai por `mover`, o `ativo` por `ativar`/`desativar`). */
export interface CamposDoCentroDeCusto {
  readonly codigo: string;
  readonly nome: string;
  readonly paiId: string | null;
  readonly ativo: boolean;
}

/** Os campos na ordem do cadastro: a comparação e a auditoria seguem esta lista. */
export const CAMPOS_DO_CENTRO_DE_CUSTO: readonly (keyof CamposDoCentroDeCusto)[] = [
  'codigo',
  'nome',
  'paiId',
  'ativo',
];

/** Um centro de custo da empresa, como gravado. */
export interface DadosDoCentroDeCusto extends CamposDoCentroDeCusto, NoDoCentroDeCusto {
  readonly id: string;
  readonly versao: number;
}

/** Um centro da empresa, pela chave. */
export interface ChaveDoCentroDeCusto {
  readonly organizacaoId: string;
  readonly id: string;
}

export interface NovoCentroDeCusto {
  readonly organizacaoId: string;
  readonly id: string;
  readonly campos: CamposDoCentroDeCusto;
}

/** Alteração com trava otimista: só grava se a linha ainda está na versão lida. */
export interface AlteracaoDoCentroDeCusto extends NovoCentroDeCusto {
  readonly versao: number;
}

const LinhaDoCentro = z.object({
  id: z.uuid(),
  codigo: z.string(),
  nome: z.string(),
  pai_id: z.uuid().nullable(),
  ativo: z.boolean(),
  versao: z.number().int(),
});
const LinhasDoCentro = z.array(LinhaDoCentro);

const COLUNAS = Prisma.sql`id, codigo, nome, pai_id, ativo, versao`;

function deLinha(linha: z.infer<typeof LinhaDoCentro>): DadosDoCentroDeCusto {
  return {
    id: linha.id,
    codigo: linha.codigo,
    nome: linha.nome,
    paiId: linha.pai_id,
    ativo: linha.ativo,
    versao: linha.versao,
  };
}

/** A linha devolvida pelo `RETURNING`; `null` se o UPDATE não pegou nenhuma (versão mudou). */
function primeira(linhas: unknown[]): DadosDoCentroDeCusto | null {
  const [linha] = LinhasDoCentro.parse(linhas);
  return linha === undefined ? null : deLinha(linha);
}

/**
 * `centros_custo` da empresa (S3.7). Toda consulta filtra por `organizacao_id`. As escritas rodam com
 * a trava da árvore já tomada (`travarArvore`), gravam só o escalar `pai_id` e sobem a `versao` com
 * `WHERE versao = :lida`. Sem DELETE (o GRANT não dá). O 23514 do gatilho não é traduzido: a
 * conferência sob a trava é exata, e o que escapar é erro interno.
 */
export class CentrosDeCustoRepository {
  /**
   * A trava da árvore da empresa até o fim da transação (`pg_advisory_xact_lock(hashtext('centros_custo'),
   * hashtext(org))`, a do gatilho). Primeiro comando de toda escrita.
   */
  async travarArvore(tx: Tx, organizacaoId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DA_ARVORE}), hashtext(${organizacaoId}::uuid::text))`;
  }

  /** Todos os centros da empresa (ativos e inativos), por código. */
  async listarDaEmpresa(tx: Tx, organizacaoId: string): Promise<DadosDoCentroDeCusto[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT ${COLUNAS} FROM centros_custo
       WHERE organizacao_id = ${organizacaoId}::uuid
       ORDER BY codigo COLLATE "C"`;
    return LinhasDoCentro.parse(linhas).map(deLinha);
  }

  /** O centro que recebe um lançamento, travado `FOR SHARE` até o COMMIT. `null` se não é da empresa. */
  async travarParaLancamento(tx: Tx, chave: ChaveDoCentroDeCusto): Promise<DadosDoCentroDeCusto | null> {
    return primeira(
      await tx.$queryRaw<unknown[]>`
        SELECT ${COLUNAS} FROM centros_custo
         WHERE organizacao_id = ${chave.organizacaoId}::uuid AND id = ${chave.id}::uuid
           FOR SHARE`,
    );
  }

  /** Nasce ativo. Código repetido estoura `23505` (`centros_custo_codigo_uk`). */
  async criar(tx: Tx, novo: NovoCentroDeCusto): Promise<DadosDoCentroDeCusto> {
    const { campos: c } = novo;
    const linhas = await tx.$queryRaw<unknown[]>`
      INSERT INTO centros_custo (id, organizacao_id, codigo, nome, pai_id)
      VALUES (${novo.id}::uuid, ${novo.organizacaoId}::uuid, ${c.codigo}, ${c.nome}, ${c.paiId}::uuid)
      RETURNING ${COLUNAS}`;
    const criado = primeira(linhas);
    if (criado === null) throw new Error('INSERT de centro de custo sem RETURNING');
    return criado;
  }

  /** Código, nome e pai, subindo a `versao`. `null` se a versão mudou desde a leitura. */
  async atualizar(tx: Tx, alteracao: AlteracaoDoCentroDeCusto): Promise<DadosDoCentroDeCusto | null> {
    const { campos: c } = alteracao;
    const linhas = await tx.$queryRaw<unknown[]>`
      UPDATE centros_custo
         SET codigo = ${c.codigo}, nome = ${c.nome}, pai_id = ${c.paiId}::uuid,
             versao = versao + 1, updated_at = now()
       WHERE id = ${alteracao.id}::uuid AND organizacao_id = ${alteracao.organizacaoId}::uuid
         AND versao = ${alteracao.versao}
      RETURNING ${COLUNAS}`;
    return primeira(linhas);
  }

  /** Ativa ou desativa, subindo a `versao`. `null` se a versão mudou desde a leitura. */
  async mudarAtivo(tx: Tx, alteracao: AlteracaoDoCentroDeCusto): Promise<DadosDoCentroDeCusto | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      UPDATE centros_custo SET ativo = ${alteracao.campos.ativo}, versao = versao + 1, updated_at = now()
       WHERE id = ${alteracao.id}::uuid AND organizacao_id = ${alteracao.organizacaoId}::uuid
         AND versao = ${alteracao.versao}
      RETURNING ${COLUNAS}`;
    return primeira(linhas);
  }
}
