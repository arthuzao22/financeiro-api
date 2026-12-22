import { z } from 'zod';
import { STATUS_DO_TITULO, type StatusDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { IdsNaEmpresa, TituloDaSolicitacao } from './solicitacoes.repository.js';

/** O que a decisão precisa saber do título. */
export interface TituloEmAprovacao {
  readonly id: string;
  readonly versao: number;
  readonly criadorId: string;
  /** Impedidos de decidir (D64 n), também quem está suspenso. */
  readonly editoresSensiveisIds: readonly string[];
}

/** O título como a central de aprovações o mostra. */
export interface ResumoDoTituloEmAprovacao {
  readonly id: string;
  readonly descricao: string;
  readonly status: StatusDoTitulo;
  readonly pessoa: { readonly id: string; readonly nome: string };
  readonly valorTotal: Dinheiro;
  /** Entre as parcelas não canceladas. */
  readonly primeiroVencimento: string;
}

const LinhasTravadas = z.array(z.object({ id: z.uuid() }));
const LinhasDoTitulo = z.array(
  z.object({
    id: z.uuid(),
    versao: z.number().int(),
    criado_por: z.uuid(),
    editores_sensiveis: z.array(z.uuid()),
  }),
);
export const LinhaDoResumo = z.object({
  id: z.uuid(),
  descricao: z.string(),
  status: z.enum(STATUS_DO_TITULO),
  pessoa_id: z.uuid(),
  pessoa_nome: z.string(),
  valor_total: z.string(),
  primeiro_vencimento: z.string(),
});

export function resumoDe(linha: z.infer<typeof LinhaDoResumo>): ResumoDoTituloEmAprovacao {
  return {
    id: linha.id,
    descricao: linha.descricao,
    status: linha.status,
    pessoa: { id: linha.pessoa_id, nome: linha.pessoa_nome },
    valorTotal: Dinheiro.deTexto(linha.valor_total),
    primeiroVencimento: linha.primeiro_vencimento,
  };
}

/** Sobre `titulos t`. */
export const PRIMEIRO_VENCIMENTO = Prisma.sql`(
             SELECT min(pa.vencimento)::text FROM parcelas pa
              WHERE pa.organizacao_id = t.organizacao_id AND pa.titulo_id = t.id
                AND pa.status <> 'cancelada')`;

function exigirTodos<T>(linhas: readonly T[], { ids }: IdsNaEmpresa): readonly T[] {
  if (linhas.length !== ids.length) throw new Error('Título da solicitação de aprovação não encontrado.');
  return linhas;
}

function tituloDe(linha: z.infer<typeof LinhasDoTitulo>[number]): TituloEmAprovacao {
  const { id, versao, criado_por, editores_sensiveis } = linha;
  return { id, versao, criadorId: criado_por, editoresSensiveisIds: editores_sensiveis };
}

/**
 * O título visto pela aprovação, na empresa ativa (`comTenant`). A solicitação sempre tem título (FK):
 * não achar é defeito nosso, menos em `buscar`, que recebe o id do cliente. Os ids das outras leituras
 * vêm sem repetir. O status só muda pelo executor.
 */
export class TituloEmAprovacaoRepository {
  /**
   * `FOR NO KEY UPDATE`, por id, a primeira trava: decisões, lotes, edições, cancelamento e baixas entram
   * em fila.
   */
  async travar(tx: Tx, titulos: IdsNaEmpresa): Promise<void> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id FROM titulos
       WHERE organizacao_id = ${titulos.organizacaoId}::uuid AND id = ANY(${[...titulos.ids]}::uuid[])
       ORDER BY id
         FOR NO KEY UPDATE`;
    exigirTodos(LinhasTravadas.parse(linhas), titulos);
  }

  /** Criador e editores: só depois de travar, em outro comando (READ COMMITTED). */
  async ler(tx: Tx, titulos: IdsNaEmpresa): Promise<TituloEmAprovacao[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, versao, criado_por, editores_sensiveis FROM titulos
       WHERE organizacao_id = ${titulos.organizacaoId}::uuid AND id = ANY(${[...titulos.ids]}::uuid[])`;
    return exigirTodos(LinhasDoTitulo.parse(linhas), titulos).map(tituloDe);
  }

  /** `null` se não é desta empresa. */
  async buscar(tx: Tx, titulo: TituloDaSolicitacao): Promise<TituloEmAprovacao | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, versao, criado_por, editores_sensiveis FROM titulos
       WHERE organizacao_id = ${titulo.organizacaoId}::uuid AND id = ${titulo.tituloId}::uuid`;
    const [linha] = LinhasDoTitulo.parse(linhas);
    return linha === undefined ? null : tituloDe(linha);
  }

  async resumir(tx: Tx, titulos: IdsNaEmpresa): Promise<ResumoDoTituloEmAprovacao[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT t.id, t.descricao, t.status, p.id AS pessoa_id, p.nome AS pessoa_nome,
             t.valor_total::text AS valor_total,
             ${PRIMEIRO_VENCIMENTO} AS primeiro_vencimento
        FROM titulos t
        JOIN pessoas p ON p.organizacao_id = t.organizacao_id AND p.id = t.pessoa_id
       WHERE t.organizacao_id = ${titulos.organizacaoId}::uuid AND t.id = ANY(${[...titulos.ids]}::uuid[])`;
    return exigirTodos(z.array(LinhaDoResumo).parse(linhas), titulos).map(resumoDe);
  }
}
