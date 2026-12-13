import { z } from 'zod';
import { Competencia, FORMATO_COMPETENCIA } from '../../domain/valores/competencia.js';
import { Dinheiro, FORMATO_DINHEIRO, FORMATO_DINHEIRO_COM_SINAL } from '../../domain/valores/dinheiro.js';
import { Documento } from '../../domain/valores/documento.js';
import { FORMATO_PERCENTUAL, Percentual } from '../../domain/valores/percentual.js';
import { TAMANHO_MAXIMO_JUSTIFICATIVA } from './justificativa.js';

export { TAMANHO_MAXIMO_JUSTIFICATIVA, TAMANHO_MINIMO_JUSTIFICATIVA } from './justificativa.js';

/**
 * Camada 2 de validação: valores comuns a vários módulos. Como no ZGo, os schemas de valor
 * conferem o formato (que vai ao OpenAPI como `type: string` + `pattern`) e transformam a
 * entrada no value object de `domain/valores`, de modo que o service já recebe `Dinheiro`,
 * `Percentual`, `Documento` e `Competencia` válidos. A validação vem antes do `transform`
 * (o value object nunca lança dentro do Zod: o erro sai como 400 `validacao` com o caminho).
 */
const LIMITE_PAGINA_PADRAO = 50;
const LIMITE_PAGINA_MAXIMO = 200;
const TAMANHO_MAXIMO_CURSOR = 512;
/** Maior forma aceita com máscara: "12.ABC.345/01DE-35". */
const TAMANHO_MAXIMO_DOCUMENTO = 18;

export const UuidSchema = z.uuid();

/** Data de calendário sem hora (`YYYY-MM-DD`), conferindo mês, dia e ano bissexto. Fica como texto. */
export const DataSchema = z.iso.date();

/**
 * Valor monetário na entrada (RN-06): só string decimal sem sinal, com ponto e até 2 casas
 * ("1234.56"). JSON number, vírgula, expoente e mais de 2 casas são recusados.
 */
export const DinheiroSchema = z
  .string()
  .regex(FORMATO_DINHEIRO, 'Use string decimal sem sinal com ponto e até 2 casas, ex.: "1234.56"')
  .transform((valor) => Dinheiro.deTexto(valor));

/** Como `DinheiroSchema`, aceitando `-` (ex.: saldo inicial de conta). */
export const DinheiroComSinalSchema = z
  .string()
  .regex(FORMATO_DINHEIRO_COM_SINAL, 'Use string decimal com ponto e até 2 casas, ex.: "-1234.56"')
  .transform((valor) => Dinheiro.deTextoComSinal(valor));

/** Percentual sem sinal, até 4 casas ("12.5", "0.0333"); o teto é de cada regra. */
export const PercentualSchema = z
  .string()
  .regex(FORMATO_PERCENTUAL, 'Use string decimal sem sinal com até 4 casas, ex.: "12.5"')
  .transform((valor) => Percentual.deTexto(valor));

/** CPF ou CNPJ (inclusive alfanumérico) com DV; sai normalizado no `Documento`. */
export const DocumentoSchema = z
  .string()
  .max(TAMANHO_MAXIMO_DOCUMENTO, { abort: true })
  .refine((valor) => Documento.ehValido(valor), 'CPF ou CNPJ inválido')
  .transform((valor) => Documento.criar(valor));

/** Mês de competência "AAAA-MM" (ano a partir de 2000). */
export const CompetenciaSchema = z
  .string()
  .regex(FORMATO_COMPETENCIA, { message: 'Use AAAA-MM, ex.: "2027-03"', abort: true })
  .refine((valor) => Competencia.ehValida(valor), 'Competência inválida')
  .transform((valor) => Competencia.deTexto(valor));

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

/** Tamanho máximo de um e-mail (RFC 5321). */
const TAMANHO_MAXIMO_EMAIL = 254;

/** E-mail recebido no corpo (login, esqueci a senha): teto antes de normalizar e conferir. */
export const EmailDeEntradaSchema = z.string().max(TAMANHO_MAXIMO_EMAIL).pipe(EmailSchema);
