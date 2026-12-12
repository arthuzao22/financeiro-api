import { z } from 'zod';
import { TAMANHO_MAXIMO_JUSTIFICATIVA } from './justificativa.js';

export { TAMANHO_MAXIMO_JUSTIFICATIVA, TAMANHO_MINIMO_JUSTIFICATIVA } from './justificativa.js';

/**
 * Camada 2 de validação: valores comuns a vários módulos. Os schemas que viram value object
 * (`DinheiroSchema`, `DocumentoSchema`, `CompetenciaSchema`) entram com `domain/valores` (S0.7).
 */
const LIMITE_PAGINA_PADRAO = 50;
const LIMITE_PAGINA_MAXIMO = 200;
const TAMANHO_MAXIMO_CURSOR = 512;

export const UuidSchema = z.uuid();

/** Data de calendário sem hora (`YYYY-MM-DD`), conferindo mês, dia e ano bissexto. Fica como texto. */
export const DataSchema = z.iso.date();

/** Campos de um período, para compor com outros schemas (o refinamento não vem junto). */
export const CamposPeriodo = { inicio: DataSchema, fim: DataSchema };

/** Datas do período; ausentes quando o filtro composto as deixa opcionais. */
export interface DatasDoPeriodo {
  readonly inicio?: string | undefined;
  readonly fim?: string | undefined;
}

/**
 * Recusa `inicio` depois de `fim` (o mesmo dia vale), com o erro apontado em `fim`. Só confere
 * quando as duas datas vieram. No Zod 4 um objeto com refinamento quebra em `.pick`, `.omit`,
 * `.partial` e `.extend`, então quem compõe aplica o refinamento no schema final:
 *
 *   z.object({ ...PaginacaoSchema.shape, ...CamposPeriodo }).strict().superRefine(exigirInicioAteFim)
 */
export function exigirInicioAteFim(periodo: DatasDoPeriodo, contexto: z.RefinementCtx): void {
  const { inicio, fim } = periodo;
  if (inicio === undefined || fim === undefined || inicio <= fim) return;
  contexto.addIssue({ code: 'custom', message: 'O início não pode ser depois do fim', path: ['fim'] });
}

/** Intervalo fechado de datas, as duas obrigatórias. */
export const PeriodoSchema = z.object(CamposPeriodo).strict().superRefine(exigirInicioAteFim);

/** Consulta das listagens: cursor opaco (`meta.proximoCursor`) e limite com teto. */
export const PaginacaoSchema = z
  .object({
    cursor: z.string().min(1).max(TAMANHO_MAXIMO_CURSOR).optional(),
    limite: z.coerce.number().int().min(1).max(LIMITE_PAGINA_MAXIMO).default(LIMITE_PAGINA_PADRAO),
  })
  .strict();

/**
 * Formato da justificativa (RN-17): texto aparado, até o teto (acima dele é 400 `validacao`).
 * Aceita ausente, vazia ou curta de propósito: quem exige é `exigirJustificativa` (422).
 */
export const JustificativaSchema = z.string().trim().max(TAMANHO_MAXIMO_JUSTIFICATIVA).optional();

/** Versão do registro para o controle de concorrência otimista (`versao` começa em 1). */
export const VersaoSchema = z.number().int().min(1);

/** E-mail normalizado: sem espaços e em minúsculas. */
export const EmailSchema = z.string().trim().toLowerCase().meta({ format: 'email' }).pipe(z.email());
