import { z } from 'zod';
import { STATUS_DO_TITULO, type StatusDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { TituloDaSolicitacao } from './solicitacoes.repository.js';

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
const LinhasDoResumo = z.array(
  z.object({
    id: z.uuid(),
    descricao: z.string(),
    status: z.enum(STATUS_DO_TITULO),
    pessoa_id: z.uuid(),
    pessoa_nome: z.string(),
    valor_total: z.string(),
    primeiro_vencimento: z.string(),
  }),
);

function exigirUm<T>([linha]: readonly T[]): T {
  if (linha === undefined) throw new Error('Título da solicitação de aprovação não encontrado.');
  return linha;
}

/**
 * O título visto pela aprovação, na empresa ativa (`comTenant`). A solicitação sempre tem título (FK):
 * não achar é defeito nosso. O status só muda pelo executor.
 */
export class TituloEmAprovacaoRepository {
  /** `FOR NO KEY UPDATE`, a primeira trava: decisões, edições, cancelamento e baixas entram em fila. */
  async travar(tx: Tx, titulo: TituloDaSolicitacao): Promise<void> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id FROM titulos
       WHERE organizacao_id = ${titulo.organizacaoId}::uuid AND id = ${titulo.tituloId}::uuid
         FOR NO KEY UPDATE`;
    exigirUm(LinhasTravadas.parse(linhas));
  }

  /** Criador e editores: só depois de travar, em outro comando (READ COMMITTED). */
  async obter(tx: Tx, titulo: TituloDaSolicitacao): Promise<TituloEmAprovacao> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, versao, criado_por, editores_sensiveis FROM titulos
       WHERE organizacao_id = ${titulo.organizacaoId}::uuid AND id = ${titulo.tituloId}::uuid`;
    const { id, versao, criado_por, editores_sensiveis } = exigirUm(LinhasDoTitulo.parse(linhas));
    return { id, versao, criadorId: criado_por, editoresSensiveisIds: editores_sensiveis };
  }

  async resumir(tx: Tx, titulo: TituloDaSolicitacao): Promise<ResumoDoTituloEmAprovacao> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT t.id, t.descricao, t.status, p.id AS pessoa_id, p.nome AS pessoa_nome,
             t.valor_total::text AS valor_total,
             (SELECT min(pa.vencimento)::text FROM parcelas pa
               WHERE pa.organizacao_id = t.organizacao_id AND pa.titulo_id = t.id
                 AND pa.status <> 'cancelada') AS primeiro_vencimento
        FROM titulos t
        JOIN pessoas p ON p.organizacao_id = t.organizacao_id AND p.id = t.pessoa_id
       WHERE t.organizacao_id = ${titulo.organizacaoId}::uuid AND t.id = ${titulo.tituloId}::uuid`;
    const linha = exigirUm(LinhasDoResumo.parse(linhas));
    return {
      id: linha.id,
      descricao: linha.descricao,
      status: linha.status,
      pessoa: { id: linha.pessoa_id, nome: linha.pessoa_nome },
      valorTotal: Dinheiro.deTexto(linha.valor_total),
      primeiroVencimento: linha.primeiro_vencimento,
    };
  }
}
