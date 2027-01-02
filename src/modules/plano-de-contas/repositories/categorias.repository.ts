import { z } from 'zod';
import type { NoDaCategoria } from '../../../domain/plano-de-contas/arvore-de-categorias.js';
import type { CategoriaDoModelo } from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import {
  FUNCOES_DE_CATEGORIA,
  type FuncaoDaCategoria,
} from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import { NATUREZAS, type CodigoDeNatureza } from '../../../domain/plano-de-contas/natureza.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { categoriaParaGravar } from './categoria-para-gravar.js';

/** Chave da trava da árvore, a mesma do gatilho `categorias_conferir`. */
const TRAVA_DA_ARVORE = 'categorias';

/** As categorias do modelo que vão para uma empresa, pais antes das filhas. */
export interface CopiaDeCategorias {
  readonly organizacaoId: string;
  readonly categoriasEmOrdemTopologica: readonly CategoriaDoModelo[];
  /** Id da linha da DRE da empresa, pelo código. */
  readonly linhas: ReadonlyMap<string, string>;
}

/** Colunas que a empresa edita (o pai por `mover`, o `ativo` por `ativar`/`desativar`). */
export interface CamposDaCategoria {
  readonly codigo: string;
  readonly nome: string;
  readonly paiId: string | null;
  readonly natureza: CodigoDeNatureza;
  readonly analitica: boolean;
  readonly linhaDreId: string | null;
  readonly ativo: boolean;
}

/** Os campos na ordem do cadastro: a comparação e a auditoria seguem esta lista. */
export const CAMPOS_DA_CATEGORIA: readonly (keyof CamposDaCategoria)[] = [
  'codigo',
  'nome',
  'paiId',
  'natureza',
  'analitica',
  'linhaDreId',
  'ativo',
];

/** Uma categoria da empresa, como gravada. */
export interface DadosDaCategoria extends CamposDaCategoria, NoDaCategoria {
  readonly id: string;
  readonly funcao: FuncaoDaCategoria | null;
  readonly versao: number;
}

export interface NovaCategoria {
  readonly organizacaoId: string;
  readonly id: string;
  readonly campos: CamposDaCategoria;
}

/** Alteração com trava otimista: só grava se a linha ainda está na versão lida. */
export interface AlteracaoDaCategoria extends NovaCategoria {
  readonly versao: number;
}

export interface MudancaDeFuncao {
  readonly organizacaoId: string;
  readonly id: string;
  readonly versao: number;
  readonly funcao: FuncaoDaCategoria | null;
}

const LinhaDaCategoria = z.object({
  id: z.uuid(),
  codigo: z.string(),
  nome: z.string(),
  pai_id: z.uuid().nullable(),
  natureza: z.enum(NATUREZAS),
  analitica: z.boolean(),
  linha_dre_id: z.uuid().nullable(),
  funcao: z.enum(FUNCOES_DE_CATEGORIA).nullable(),
  ativo: z.boolean(),
  versao: z.number().int(),
});
const LinhasDaCategoria = z.array(LinhaDaCategoria);
const Contagem = z.array(z.object({ total: z.number().int() }));
const Existencia = z.array(z.object({ existe: z.boolean() }));

/** Uma categoria da empresa, pela chave. */
export interface ChaveDaCategoria {
  readonly organizacaoId: string;
  readonly id: string;
}

const COLUNAS = Prisma.sql`id, codigo, nome, pai_id, natureza, analitica, linha_dre_id, funcao, ativo, versao`;

function deLinha(linha: z.infer<typeof LinhaDaCategoria>): DadosDaCategoria {
  return {
    id: linha.id,
    codigo: linha.codigo,
    nome: linha.nome,
    paiId: linha.pai_id,
    natureza: linha.natureza,
    analitica: linha.analitica,
    linhaDreId: linha.linha_dre_id,
    funcao: linha.funcao,
    ativo: linha.ativo,
    versao: linha.versao,
  };
}

/** A linha devolvida pelo `RETURNING`; `null` se o UPDATE não pegou nenhuma (versão mudou). */
function primeira(linhas: unknown[]): DadosDaCategoria | null {
  const [linha] = LinhasDaCategoria.parse(linhas);
  return linha === undefined ? null : deLinha(linha);
}

/**
 * `categorias` da empresa (plano de contas). Toda consulta filtra por `organizacao_id`. As escritas
 * da S3.5 rodam com a trava da árvore já tomada (`travarArvore`), gravam só o escalar `pai_id` e
 * sobem a `versao` com `WHERE versao = :lida`. Sem DELETE (o GRANT não dá).
 */
export class CategoriasRepository {
  async existeAlguma(tx: Tx, organizacaoId: string): Promise<boolean> {
    const categoria = await tx.categoria.findFirst({ where: { organizacaoId }, select: { id: true } });
    return categoria !== null;
  }

  /**
   * A trava da árvore da empresa até o fim da transação (`pg_advisory_xact_lock(hashtext('categorias'),
   * hashtext(org))`, a do gatilho), pega antes da primeira gravação: sem ela, duas transações que
   * gravam várias linhas podem se travar uma à outra no meio do lote.
   */
  async travarArvore(tx: Tx, organizacaoId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DA_ARVORE}), hashtext(${organizacaoId}::uuid::text))`;
  }

  /** Insere as categorias com ids novos; pai e linha da DRE trocados pelos ids da empresa. */
  async criarCopia(tx: Tx, copia: CopiaDeCategorias): Promise<void> {
    const ordem = copia.categoriasEmOrdemTopologica;
    const ids = {
      linhas: copia.linhas,
      categorias: new Map(ordem.map((categoria) => [categoria.codigo, novoUuidV7()])),
    };
    const data = ordem.map((categoria) => ({
      ...categoriaParaGravar(categoria, ids),
      organizacaoId: copia.organizacaoId,
    }));
    await tx.categoria.createMany({ data });
  }

  /** Todas as categorias da empresa (ativas e inativas), por código. */
  async listarDaEmpresa(tx: Tx, organizacaoId: string): Promise<DadosDaCategoria[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT ${COLUNAS} FROM categorias
       WHERE organizacao_id = ${organizacaoId}::uuid
       ORDER BY codigo COLLATE "C"`;
    return LinhasDaCategoria.parse(linhas).map(deLinha);
  }

  /** Nasce ativa e sem função. Código repetido estoura `23505` (`categorias_codigo_uk`). */
  async criar(tx: Tx, nova: NovaCategoria): Promise<DadosDaCategoria> {
    const { campos: c } = nova;
    const linhas = await tx.$queryRaw<unknown[]>`
      INSERT INTO categorias (id, organizacao_id, codigo, nome, pai_id, natureza, analitica, linha_dre_id)
      VALUES (${nova.id}::uuid, ${nova.organizacaoId}::uuid, ${c.codigo}, ${c.nome}, ${c.paiId}::uuid,
              ${c.natureza}, ${c.analitica}, ${c.linhaDreId}::uuid)
      RETURNING ${COLUNAS}`;
    const criada = primeira(linhas);
    if (criada === null) throw new Error('INSERT de categoria sem RETURNING');
    return criada;
  }

  /** Todos os campos editáveis, subindo a `versao`. `null` se a versão mudou desde a leitura. */
  async atualizar(tx: Tx, alteracao: AlteracaoDaCategoria): Promise<DadosDaCategoria | null> {
    const { campos: c } = alteracao;
    const linhas = await tx.$queryRaw<unknown[]>`
      UPDATE categorias
         SET codigo = ${c.codigo}, nome = ${c.nome}, pai_id = ${c.paiId}::uuid, natureza = ${c.natureza},
             analitica = ${c.analitica}, linha_dre_id = ${c.linhaDreId}::uuid, ativo = ${c.ativo},
             versao = versao + 1, updated_at = now()
       WHERE id = ${alteracao.id}::uuid AND organizacao_id = ${alteracao.organizacaoId}::uuid
         AND versao = ${alteracao.versao}
      RETURNING ${COLUNAS}`;
    return primeira(linhas);
  }

  /** Grava ou tira a função (`null`), subindo a `versao`. `null` se a versão mudou. */
  async mudarFuncao(tx: Tx, mudanca: MudancaDeFuncao): Promise<DadosDaCategoria | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      UPDATE categorias SET funcao = ${mudanca.funcao}, versao = versao + 1, updated_at = now()
       WHERE id = ${mudanca.id}::uuid AND organizacao_id = ${mudanca.organizacaoId}::uuid
         AND versao = ${mudanca.versao}
      RETURNING ${COLUNAS}`;
    return primeira(linhas);
  }

  /**
   * Trava a linha da categoria até o fim da transação (`FOR NO KEY UPDATE`, depois da trava da
   * árvore; a mesma força do UPDATE que vem depois, sem barrar o `FOR KEY SHARE` das FKs): a criação
   * e a edição de título a travam com `FOR SHARE` antes de gravar o rateio, então a consulta de uso
   * feita depois desta trava enxerga o rateio já confirmado (D56). Ordem global das travas: plano
   * (árvore → categoria) e título (pessoa → categorias por id → centros → conta); título nunca pega a
   * trava da árvore, senão abre ciclo.
   */
  async travarCategoria(tx: Tx, chave: ChaveDaCategoria): Promise<void> {
    await tx.$queryRaw<unknown[]>`
      SELECT id FROM categorias
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND id = ${chave.id}::uuid
         FOR NO KEY UPDATE`;
  }

  /**
   * A categoria que recebe um lançamento, travada `FOR SHARE`, como no rateio do título: ninguém a desativa
   * nem muda a natureza até o COMMIT. `null` se não é da empresa.
   */
  async travarParaLancamento(tx: Tx, chave: ChaveDaCategoria): Promise<DadosDaCategoria | null> {
    return primeira(
      await tx.$queryRaw<unknown[]>`
        SELECT ${COLUNAS} FROM categorias
         WHERE organizacao_id = ${chave.organizacaoId}::uuid AND id = ${chave.id}::uuid
           FOR SHARE`,
    );
  }

  /** D56 (P-36): a categoria aparece no rateio de algum título não cancelado da empresa. */
  async emUsoEmTitulo(tx: Tx, chave: ChaveDaCategoria): Promise<boolean> {
    const consulta = Prisma.sql`
      SELECT EXISTS (
        SELECT 1 FROM titulo_rateios r
          JOIN titulos t ON t.organizacao_id = r.organizacao_id AND t.id = r.titulo_id
         WHERE r.organizacao_id = ${chave.organizacaoId}::uuid AND r.categoria_id = ${chave.id}::uuid
           AND t.status <> 'cancelado'
      ) AS existe`;
    const [linha] = Existencia.parse(await tx.$queryRaw<unknown[]>(consulta));
    return linha?.existe ?? false;
  }

  /**
   * D119 (i): a categoria aparece no rateio de alguma recorrência ativa ou pausada da empresa. Criar e editar a
   * recorrência travam a categoria que entra (`FOR SHARE`), como no título.
   */
  async emUsoEmRecorrencia(tx: Tx, chave: ChaveDaCategoria): Promise<boolean> {
    const consulta = Prisma.sql`
      SELECT EXISTS (
        SELECT 1 FROM recorrencia_rateios x
          JOIN recorrencias r ON r.id = x.recorrencia_id AND (r.organizacao_id = x.organizacao_id) IS TRUE
         WHERE x.organizacao_id = ${chave.organizacaoId}::uuid AND x.categoria_id = ${chave.id}::uuid
           AND r.status IN ('ativa', 'pausada')
      ) AS existe`;
    const [linha] = Existencia.parse(await tx.$queryRaw<unknown[]>(consulta));
    return linha?.existe ?? false;
  }

  /** Quantas categorias ativas apontam a linha da DRE. */
  async contarAtivasNaLinha(tx: Tx, chave: { organizacaoId: string; linhaDreId: string }): Promise<number> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT count(*)::int AS total FROM categorias
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND linha_dre_id = ${chave.linhaDreId}::uuid
         AND ativo`;
    const [linha] = Contagem.parse(linhas);
    return linha?.total ?? 0;
  }
}
