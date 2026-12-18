import { z } from 'zod';
import { JANELAS_DA_AGENDA, type JanelaDaAgenda } from '../../../domain/titulos/janela-da-agenda.js';
import { STATUS_DA_PARCELA, type StatusDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import { TIPOS_DO_TITULO, type TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { DataSchema, PaginacaoSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { exigirOrdem } from './filtros-dos-titulos.js';

/** D53 (b): `em_aberto` (padrão: aberta e parcial), um dos status ou `todas`. */
export const SITUACOES_DA_PARCELA = ['em_aberto', ...STATUS_DA_PARCELA, 'todas'] as const;
export type SituacaoDaParcela = (typeof SITUACOES_DA_PARCELA)[number];

/** Os status que cada situação consulta. */
export const STATUS_DA_SITUACAO_DA_PARCELA: Readonly<Record<SituacaoDaParcela, readonly StatusDaParcela[]>> =
  {
    em_aberto: ['aberta', 'parcial'],
    aberta: ['aberta'],
    parcial: ['parcial'],
    liquidada: ['liquidada'],
    cancelada: ['cancelada'],
    todas: STATUS_DA_PARCELA,
  };

/** As janelas só olham parcelas que ainda devem (D53 j). */
const SITUACOES_COM_JANELA: ReadonlySet<SituacaoDaParcela> = new Set(['em_aberto', 'aberta', 'parcial']);

/** `GET /parcelas`: a agenda por parcela, por vencimento (D53 i, j). */
export interface EntradaListarParcelas {
  readonly cursor?: string | undefined;
  readonly limite: number;
  readonly tipo?: TipoDoTitulo | undefined;
  readonly situacao: SituacaoDaParcela;
  readonly janela?: JanelaDaAgenda | undefined;
  readonly vencimentoDe?: string | undefined;
  readonly vencimentoAte?: string | undefined;
  readonly pessoaId?: string | undefined;
}

/** `vencimentoDe` ≤ `vencimentoAte` (o mesmo dia vale); o erro aponta o `vencimentoAte`. */
function periodo(entrada: EntradaListarParcelas, contexto: z.RefinementCtx): void {
  const { vencimentoDe: de, vencimentoAte: ate } = entrada;
  exigirOrdem({ de, ate, depois: (inicio, fim) => inicio > fim, campo: 'vencimentoAte' }, contexto);
}

/** `janela` não combina com o período nem com situação fora de em_aberto, aberta e parcial. */
function janelaCompativel(entrada: EntradaListarParcelas, contexto: z.RefinementCtx): void {
  if (entrada.janela === undefined) return;
  const comPeriodo = entrada.vencimentoDe !== undefined || entrada.vencimentoAte !== undefined;
  if (comPeriodo) {
    contexto.addIssue({ code: 'custom', message: 'janela não combina com o período', path: ['janela'] });
  }
  if (!SITUACOES_COM_JANELA.has(entrada.situacao)) {
    const message = 'janela só com situacao em_aberto, aberta ou parcial';
    contexto.addIssue({ code: 'custom', message, path: ['janela'] });
  }
}

function regras(entrada: EntradaListarParcelas, contexto: z.RefinementCtx): void {
  periodo(entrada, contexto);
  janelaCompativel(entrada, contexto);
}

export class ListarParcelasValidator extends ValidadorEntrada<EntradaListarParcelas> {
  protected readonly schema = z
    .object({
      ...PaginacaoSchema.shape,
      tipo: z.enum(TIPOS_DO_TITULO).optional(),
      situacao: z
        .enum(SITUACOES_DA_PARCELA)
        .default('em_aberto')
        .describe('em_aberto (padrão: aberta e parcial), um status ou todas'),
      janela: z
        .enum(JANELAS_DA_AGENDA)
        .optional()
        .describe(
          'vencidas: vencimento antes de hoje; hoje: vence a partir de hoje e a data prevista ' +
            '(programada ou o vencimento) é até hoje; semana: idem até o domingo da semana corrente ' +
            '(segunda a domingo). Não combina com vencimentoDe/vencimentoAte nem com situação liquidada, ' +
            'cancelada ou todas (400)',
        ),
      vencimentoDe: DataSchema.optional().describe('Vencimento a partir desta data (inclusive)'),
      vencimentoAte: DataSchema.optional().describe('Vencimento até esta data (inclusive)'),
      pessoaId: UuidSchema.optional(),
    })
    .strict()
    .superRefine(regras);
}
