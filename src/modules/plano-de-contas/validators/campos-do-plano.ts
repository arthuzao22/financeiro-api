import { z } from 'zod';
import type { SinalDeLinhaDre, TipoDeLinhaDre } from '../../../domain/plano-de-contas/entrada-do-modelo.js';

/** Posição da linha na DRE: de 1 a 999. */
export const ORDEM_MAXIMA = 999;

/** Código, nome, PATCH e filtro comuns aos cadastros em árvore (S3.7: `shared/validators`). */
export {
  algumCampoAlemDaVersao,
  CodigoDeCadastroSchema as CodigoSchema,
  FiltroAtivoSchema,
  NomeDeCadastroSchema as NomeDoPlanoSchema,
} from '../../../shared/validators/campos-de-cadastro.js';

export const OrdemSchema = z
  .number()
  .int()
  .min(1)
  .max(ORDEM_MAXIMA)
  .describe('Posição na DRE, única entre as linhas');

/** Tipo e sinal de uma linha da DRE, quando os dois vieram. */
export interface TipoESinal {
  readonly tipo: TipoDeLinhaDre;
  readonly sinal: SinalDeLinhaDre | null;
}

/** Sinal só na linha `soma`, e nela obrigatório (CHECK `*_linhas_dre_sinal_ck`). */
export function sinalCoerente(linha: TipoESinal, contexto: z.RefinementCtx): void {
  if ((linha.tipo === 'soma') === (linha.sinal !== null)) return;
  const message = linha.tipo === 'soma' ? 'Linha soma exige sinal' : 'Linha subtotal não tem sinal';
  contexto.addIssue({ code: 'custom', message, path: ['sinal'] });
}
