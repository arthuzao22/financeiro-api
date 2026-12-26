import { z } from 'zod';
import {
  STATUS_DO_TITULO,
  TIPOS_DO_TITULO,
  type StatusDoTitulo,
  type TipoDoTitulo,
} from '../../../domain/titulos/titulo.maquina.js';
import type { Competencia } from '../../../domain/valores/competencia.js';
import {
  CompetenciaSchema,
  DataSchema,
  textoDeCadastro,
  UuidSchema,
} from '../../../shared/validators/schemas-comuns.js';

/** Teto técnico do texto de busca. */
const TAMANHO_MAXIMO_BUSCA = 100;

/** D53 (b): um dos status, `nao_cancelados` (padrão) ou `todos`. */
export const SITUACOES_DO_TITULO = [...STATUS_DO_TITULO, 'nao_cancelados', 'todos'] as const;
export type SituacaoDoTitulo = (typeof SITUACOES_DO_TITULO)[number];

/** Os status que cada situação consulta. */
export const STATUS_DA_SITUACAO_DO_TITULO: Readonly<Record<SituacaoDoTitulo, readonly StatusDoTitulo[]>> = {
  aguardando_aprovacao: ['aguardando_aprovacao'],
  aberto: ['aberto'],
  rejeitado: ['rejeitado'],
  liquidado: ['liquidado'],
  cancelado: ['cancelado'],
  nao_cancelados: STATUS_DO_TITULO.filter((status) => status !== 'cancelado'),
  todos: STATUS_DO_TITULO,
};

/** Filtros comuns da lista e dos totais (D53 b–g), combinados com E. */
export interface FiltrosDosTitulos {
  readonly tipo?: TipoDoTitulo | undefined;
  readonly situacao: SituacaoDoTitulo;
  readonly vencidos?: boolean | undefined;
  readonly vencimentoDe?: string | undefined;
  readonly vencimentoAte?: string | undefined;
  readonly competenciaDe?: Competencia | undefined;
  readonly competenciaAte?: Competencia | undefined;
  readonly pessoaId?: string | undefined;
  readonly categoriaId?: string | undefined;
  readonly centroDeCustoId?: string | undefined;
  readonly busca?: string | undefined;
}

/**
 * Campos do filtro para compor com a paginação. O refinamento (`ordemDosPeriodos`) vai no schema
 * final: no Zod 4 um objeto refinado não se estende.
 */
export const CamposDoFiltroDeTitulos = {
  tipo: z.enum(TIPOS_DO_TITULO).optional(),
  situacao: z
    .enum(SITUACOES_DO_TITULO)
    .default('nao_cancelados')
    .describe('Um status, nao_cancelados (padrão: todos menos cancelado) ou todos'),
  vencidos: z
    .enum(['true', 'false'])
    .optional()
    .transform((valor) => (valor === undefined ? undefined : valor === 'true'))
    .describe(
      'true: alguma parcela aberta ou parcial vencida antes de hoje (fuso da empresa); ' +
        'false: nenhuma (inclui liquidados)',
    ),
  vencimentoDe: DataSchema.optional().describe(
    'Alguma parcela (não cancelada; no título cancelado, qualquer uma) vence a partir desta data',
  ),
  vencimentoAte: DataSchema.optional().describe('Alguma parcela vence até esta data (inclusive)'),
  competenciaDe: CompetenciaSchema.optional().describe('"AAAA-MM", inclusive'),
  competenciaAte: CompetenciaSchema.optional().describe('"AAAA-MM", inclusive'),
  pessoaId: UuidSchema.optional(),
  categoriaId: UuidSchema.optional().describe('Alguma linha do rateio nesta categoria (sem as filhas)'),
  centroDeCustoId: UuidSchema.optional().describe('Alguma linha do rateio neste centro de custo'),
  busca: textoDeCadastro(TAMANHO_MAXIMO_BUSCA)
    .optional()
    .describe('Parte da descrição, do número do documento ou do nome (ou nome fantasia) da pessoa'),
};

export interface Par<T> {
  readonly de: T | undefined;
  readonly ate: T | undefined;
  readonly depois: (de: T, ate: T) => boolean;
  readonly campo: string;
}

/** `de` ≤ `ate` quando os dois vierem; o erro aponta o `campo` (o `...Ate`). */
export function exigirOrdem<T>(par: Par<T>, contexto: z.RefinementCtx): void {
  if (par.de === undefined || par.ate === undefined || !par.depois(par.de, par.ate)) return;
  contexto.addIssue({ code: 'custom', message: 'O início não pode ser depois do fim', path: [par.campo] });
}

/**
 * `...De` ≤ `...Ate` nos dois pares (o mesmo valor vale); o erro aponta o `...Ate`. Com outro erro, a
 * competência pode ainda ser o texto recebido: não compara.
 */
export function ordemDosPeriodos(filtros: FiltrosDosTitulos, contexto: z.RefinementCtx): void {
  if (contexto.issues.length > 0) return;
  exigirOrdem(
    {
      de: filtros.vencimentoDe,
      ate: filtros.vencimentoAte,
      depois: (de, ate) => de > ate,
      campo: 'vencimentoAte',
    },
    contexto,
  );
  exigirOrdem(
    {
      de: filtros.competenciaDe,
      ate: filtros.competenciaAte,
      depois: (de, ate) => de.maiorQue(ate),
      campo: 'competenciaAte',
    },
    contexto,
  );
}
