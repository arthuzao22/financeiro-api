import { z } from 'zod';
import {
  SINAIS_DE_LINHA_DRE,
  TIPOS_DE_LINHA_DRE,
  type LinhaDoModelo,
  type SinalDeLinhaDre,
  type TipoDeLinhaDre,
} from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';

/** As linhas do modelo que vão para uma empresa. */
export interface CopiaDeLinhas {
  readonly organizacaoId: string;
  readonly linhas: readonly LinhaDoModelo[];
}

/** Colunas que a empresa edita (a ordem por `reordenar`, o `ativo` por `ativar`/`desativar`). */
export interface CamposDaLinhaDre {
  readonly codigo: string;
  readonly nome: string;
  readonly sinal: SinalDeLinhaDre | null;
}

/** Uma linha da DRE da empresa, como gravada. */
export interface DadosDaLinhaDre extends CamposDaLinhaDre {
  readonly id: string;
  readonly ordem: number;
  readonly tipo: TipoDeLinhaDre;
  readonly ativo: boolean;
  readonly versao: number;
}

export interface NovaLinhaDre extends CamposDaLinhaDre {
  readonly organizacaoId: string;
  readonly id: string;
  readonly ordem: number;
  readonly tipo: TipoDeLinhaDre;
}

export interface AlteracaoDaLinhaDre extends CamposDaLinhaDre {
  readonly organizacaoId: string;
  readonly id: string;
  readonly versao: number;
}

export interface MudancaDeAtivoDaLinha {
  readonly organizacaoId: string;
  readonly id: string;
  readonly versao: number;
  readonly ativo: boolean;
}

/** Nova posição de uma linha, com a versão lida. */
export interface PosicaoDaLinha {
  readonly id: string;
  readonly versao: number;
  readonly ordem: number;
}

const LinhaDaDre = z.object({
  id: z.uuid(),
  codigo: z.string(),
  nome: z.string(),
  ordem: z.number().int(),
  tipo: z.enum(TIPOS_DE_LINHA_DRE),
  sinal: z.enum(SINAIS_DE_LINHA_DRE).nullable(),
  ativo: z.boolean(),
  versao: z.number().int(),
});
const LinhasDaDre = z.array(LinhaDaDre);

const COLUNAS = Prisma.sql`id, codigo, nome, ordem, tipo, sinal, ativo, versao`;

/** A linha devolvida pelo `RETURNING`; `null` se o UPDATE não pegou nenhuma (versão mudou). */
function primeira(linhas: unknown[]): DadosDaLinhaDre | null {
  const [linha] = LinhasDaDre.parse(linhas);
  return linha ?? null;
}

/**
 * `linhas_dre` da empresa (estrutura da DRE). Toda consulta filtra por `organizacao_id`, também
 * em `comAdmin`/`comSistema`, em que o RLS deixa ver todas as empresas.
 */
export class LinhasDreRepository {
  async existeAlguma(tx: Tx, organizacaoId: string): Promise<boolean> {
    const linha = await tx.linhaDre.findFirst({ where: { organizacaoId }, select: { id: true } });
    return linha !== null;
  }

  /**
   * Insere as linhas com ids novos (sem upsert: a unicidade da ordem é adiável) e devolve o id de
   * cada uma pelo código.
   */
  async criarCopia(tx: Tx, copia: CopiaDeLinhas): Promise<ReadonlyMap<string, string>> {
    const data = copia.linhas.map((linha) => ({
      id: novoUuidV7(),
      organizacaoId: copia.organizacaoId,
      codigo: linha.codigo,
      nome: linha.nome,
      ordem: linha.ordem,
      tipo: linha.tipo,
      sinal: linha.sinal,
    }));
    await tx.linhaDre.createMany({ data });
    return new Map(data.map((linha) => [linha.codigo, linha.id]));
  }

  /** Todas as linhas da empresa (ativas e inativas), por ordem. */
  async listar(tx: Tx, organizacaoId: string): Promise<DadosDaLinhaDre[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT ${COLUNAS} FROM linhas_dre WHERE organizacao_id = ${organizacaoId}::uuid ORDER BY ordem`;
    return LinhasDaDre.parse(linhas);
  }

  /**
   * Nasce ativa. Código repetido estoura `23505` (`linhas_dre_codigo_uk`); a ordem repetida só no
   * `conferirOrdemUnica` (a unicidade é adiável).
   */
  async criar(tx: Tx, nova: NovaLinhaDre): Promise<DadosDaLinhaDre> {
    const linhas = await tx.$queryRaw<unknown[]>`
      INSERT INTO linhas_dre (id, organizacao_id, codigo, nome, ordem, tipo, sinal)
      VALUES (${nova.id}::uuid, ${nova.organizacaoId}::uuid, ${nova.codigo}, ${nova.nome}, ${nova.ordem},
              ${nova.tipo}, ${nova.sinal})
      RETURNING ${COLUNAS}`;
    const criada = primeira(linhas);
    if (criada === null) throw new Error('INSERT de linha da DRE sem RETURNING');
    return criada;
  }

  /** Código, nome e sinal, subindo a `versao`. `null` se a versão mudou desde a leitura. */
  async atualizar(tx: Tx, alteracao: AlteracaoDaLinhaDre): Promise<DadosDaLinhaDre | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      UPDATE linhas_dre
         SET codigo = ${alteracao.codigo}, nome = ${alteracao.nome}, sinal = ${alteracao.sinal},
             versao = versao + 1, updated_at = now()
       WHERE id = ${alteracao.id}::uuid AND organizacao_id = ${alteracao.organizacaoId}::uuid
         AND versao = ${alteracao.versao}
      RETURNING ${COLUNAS}`;
    return primeira(linhas);
  }

  /** `UPDATE ... SET ativo WHERE versao = :lida`; `null` se a versão mudou. */
  async mudarAtivo(tx: Tx, mudanca: MudancaDeAtivoDaLinha): Promise<DadosDaLinhaDre | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      UPDATE linhas_dre SET ativo = ${mudanca.ativo}, versao = versao + 1, updated_at = now()
       WHERE id = ${mudanca.id}::uuid AND organizacao_id = ${mudanca.organizacaoId}::uuid
         AND versao = ${mudanca.versao}
      RETURNING ${COLUNAS}`;
    return primeira(linhas);
  }

  /**
   * Um único UPDATE para todas as posições (a unicidade da ordem, adiável, deixa trocar duas linhas
   * de lugar), cada linha só na versão lida. Devolve os ids gravados; quem chama confere se são
   * todos e chama `conferirOrdemUnica`. Nunca upsert por ordem.
   */
  async reordenar(tx: Tx, organizacaoId: string, posicoes: readonly PosicaoDaLinha[]): Promise<string[]> {
    const ids = posicoes.map((posicao) => posicao.id);
    const versoes = posicoes.map((posicao) => posicao.versao);
    const ordens = posicoes.map((posicao) => posicao.ordem);
    const linhas = await tx.$queryRaw<unknown[]>`
      UPDATE linhas_dre l SET ordem = p.ordem, versao = l.versao + 1, updated_at = now()
        FROM unnest(${ids}::uuid[], ${versoes}::int[], ${ordens}::int[]) AS p(id, versao, ordem)
       WHERE l.id = p.id AND l.organizacao_id = ${organizacaoId}::uuid AND l.versao = p.versao
      RETURNING l.id`;
    return z
      .array(z.object({ id: z.uuid() }))
      .parse(linhas)
      .map((linha) => linha.id);
  }

  /**
   * Confere agora a unicidade adiável da ordem (`linhas_dre_ordem_uk`): o 23505 sai aqui, dentro da
   * escrita (e vira 409), e não no COMMIT (onde viraria 500).
   */
  async conferirOrdemUnica(tx: Tx): Promise<void> {
    await tx.$executeRaw`SET CONSTRAINTS linhas_dre_ordem_uk IMMEDIATE`;
  }
}
