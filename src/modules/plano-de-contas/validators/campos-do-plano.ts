import { z } from 'zod';
import type { SinalDeLinhaDre, TipoDeLinhaDre } from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import { textoDeCadastro } from '../../../shared/validators/schemas-comuns.js';

const TAMANHO_MAXIMO_NOME = 100;
/** Posição da linha na DRE: de 1 a 999. */
export const ORDEM_MAXIMA = 999;

/**
 * Código de linha ou categoria (modelo e empresa): começa com letra ou dígito; até 40 caracteres
 * (letras, dígitos, `.`, `_`, `-`). O desenho previa 20, mas o modelo inicial tem códigos de linha
 * maiores (`despesas_administrativas`, 24) e o GET precisa voltar no PUT.
 */
export const FORMATO_CODIGO_DO_MODELO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

export const CodigoSchema = z
  .string()
  .regex(
    FORMATO_CODIGO_DO_MODELO,
    'Use até 40 letras, dígitos, ".", "_" ou "-", começando por letra ou dígito',
  );

/** Nome de linha ou categoria. */
export const NomeDoPlanoSchema = textoDeCadastro(TAMANHO_MAXIMO_NOME);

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

/** PATCH: ao menos um campo além da `versao`. */
export function algumCampoAlemDaVersao(
  entrada: Readonly<Record<string, unknown>>,
  contexto: z.RefinementCtx,
): void {
  const campos = Object.entries(entrada).filter(
    ([chave, valor]) => chave !== 'versao' && valor !== undefined,
  );
  if (campos.length > 0) return;
  contexto.addIssue({ code: 'custom', message: 'Envie ao menos um campo para alterar', path: [] });
}

/** `?ativo=true|false`; sem o filtro, ativas e inativas. */
export const FiltroAtivoSchema = z
  .enum(['true', 'false'])
  .optional()
  .transform((valor) => (valor === undefined ? undefined : valor === 'true'))
  .describe('Sem o filtro, ativas e inativas');
