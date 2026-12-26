import { z } from 'zod';
import { Competencia, FORMATO_COMPETENCIA } from '../../domain/valores/competencia.js';
import { DataDeNegocio, FUSO_PADRAO } from '../../domain/valores/data-de-negocio.js';
import { Dinheiro, FORMATO_DINHEIRO, FORMATO_DINHEIRO_COM_SINAL } from '../../domain/valores/dinheiro.js';
import { Documento } from '../../domain/valores/documento.js';
import { FORMATO_PERCENTUAL, Percentual } from '../../domain/valores/percentual.js';
import {
  cabeNoTetoDaJustificativa,
  semControleNaJustificativa,
  TAMANHO_MAXIMO_JUSTIFICATIVA,
} from './justificativa.js';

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

/**
 * Sempre em minúsculas, como o Postgres devolve: o UUID em maiúsculas é o mesmo id (RFC 9562), e os
 * ids da entrada são comparados em memória com os gravados.
 */
export const UuidSchema = z.uuid().toLowerCase();

/**
 * Data de calendário sem hora (`YYYY-MM-DD`), conferindo mês, dia e ano bissexto. Fica como texto.
 * O ano 0000 passa no formato ISO, mas não existe no domínio nem no banco.
 */
export const DataSchema = z.iso
  .date({ abort: true })
  .refine((valor) => DataDeNegocio.ehValida(valor), 'Data inválida (ano de 1 a 9999)');

/** Data de negócio "AAAA-MM-DD" que sai como `DataDeNegocio` (ano de 1 a 9999). */
export const DataDeNegocioSchema = z.iso
  .date({ abort: true })
  .refine((valor) => DataDeNegocio.ehValida(valor), 'Data fora da faixa')
  .transform((valor) => DataDeNegocio.deTexto(valor));

/** Teto da descrição do título e da movimentação. */
export const TAMANHO_MAXIMO_DESCRICAO = 200;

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
 * Teto bruto da justificativa, antes de normalizar: um caractere em NFC decompõe em até 4 code points
 * (2 unidades UTF-16 cada no pior caso, já coberto pela folga). Só barra entrada absurda; o teto
 * de verdade (500) é conferido no texto como fica gravado.
 */
const FATOR_DE_DECOMPOSICAO = 4;
const TAMANHO_BRUTO_MAXIMO_JUSTIFICATIVA = TAMANHO_MAXIMO_JUSTIFICATIVA * FATOR_DE_DECOMPOSICAO;
/** O recorte de `semControleNaJustificativa` para o contrato (`\p{Cc}` menos U+000A e U+000D, e U+2028/U+2029). */
const SEM_CONTROLE_NA_JUSTIFICATIVA_NO_CONTRATO =
  '^[^\\u0000-\\u0009\\u000B-\\u000C\\u000E-\\u001F\\u007F-\\u009F\\u2028\\u2029]*$';

/**
 * Formato da justificativa (RN-17): texto aparado, sem caractere de controle (só a quebra de linha)
 * nem separador U+2028/U+2029, até 500 caracteres (code points, depois de normalizar em NFC e tirar
 * os invisíveis, como fica gravado). Fora disso é 400 `validacao`. Aceita ausente, vazia ou curta de
 * propósito: quem exige o mínimo é `exigirJustificativa` (422).
 */
export const JustificativaSchema = z
  .string()
  .max(TAMANHO_BRUTO_MAXIMO_JUSTIFICATIVA, { abort: true })
  .trim()
  .refine(semControleNaJustificativa, 'Caractere de controle não é aceito (só a quebra de linha)')
  .refine(cabeNoTetoDaJustificativa, `Máximo de ${String(TAMANHO_MAXIMO_JUSTIFICATIVA)} caracteres`)
  .meta({ maxLength: TAMANHO_MAXIMO_JUSTIFICATIVA, pattern: SEM_CONTROLE_NA_JUSTIFICATIVA_NO_CONTRATO })
  .optional();

/** Versão do registro para o controle de concorrência otimista (`versao` começa em 1). */
export const VersaoSchema = z.number().int().min(1);

/** E-mail normalizado: sem espaços e em minúsculas. */
export const EmailSchema = z.string().trim().toLowerCase().meta({ format: 'email' }).pipe(z.email());

/** Tamanho máximo de um e-mail (RFC 5321). */
const TAMANHO_MAXIMO_EMAIL = 254;

/** E-mail recebido no corpo (login, esqueci a senha): teto antes de normalizar e conferir. */
export const EmailDeEntradaSchema = z.string().max(TAMANHO_MAXIMO_EMAIL).pipe(EmailSchema);

/** Maior nome IANA de fuso tem 32 caracteres; o teto barra entrada absurda antes do `Intl`. */
const TAMANHO_MAXIMO_FUSO = 64;

/** Fuso IANA conhecido pelo runtime, gravado como veio (`America/Sao_Paulo`); datas de negócio viram dia nele. */
export const FusoSchema = z
  .string()
  .max(TAMANHO_MAXIMO_FUSO, { abort: true })
  .refine((valor) => DataDeNegocio.ehFusoValido(valor), 'Fuso IANA inválido, ex.: "America/Sao_Paulo"')
  .meta({
    description: 'Fuso IANA (nome da base tz, cada parte começando em maiúscula) que o runtime reconhece',
    examples: [FUSO_PADRAO],
  });

/** As 27 unidades da federação. */
export const UFS = [
  'AC',
  'AL',
  'AP',
  'AM',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MT',
  'MS',
  'MG',
  'PA',
  'PB',
  'PR',
  'PE',
  'PI',
  'RJ',
  'RN',
  'RS',
  'RO',
  'RR',
  'SC',
  'SP',
  'SE',
  'TO',
] as const;

const SIGLAS_DE_UF: ReadonlySet<string> = new Set(UFS);
const TAMANHO_DA_UF = 2;

/** UF em maiúsculas (aceita minúsculas na entrada). */
export const UfSchema = z
  .string()
  .trim()
  .toUpperCase()
  .length(TAMANHO_DA_UF)
  .refine((valor) => SIGLAS_DE_UF.has(valor), 'UF inválida')
  .meta({ description: 'Sigla da UF (AC a TO); minúsculas viram maiúsculas', examples: ['SP'] });

const FORMATO_CEP = /^\d{5}-?\d{3}$/;
const SEPARADOR_DO_CEP = /-/g;

/** CEP com ou sem hífen; sai só com os 8 dígitos. */
export const CepSchema = z
  .string()
  .trim()
  .regex(FORMATO_CEP, 'Use 8 dígitos, com ou sem hífen, ex.: "01310-100"')
  .transform((valor) => valor.replace(SEPARADOR_DO_CEP, ''));

/** Dígitos, espaço, parênteses, hífen, ponto e `+` no início; de 8 a 20 caracteres, ao menos 8 dígitos. */
const FORMATO_TELEFONE = /^(?=(?:\D*\d){8})\+?[\d ().-]{8,20}$/;

/** Telefone de contato como o cliente escreve (sem normalizar). */
export const TelefoneSchema = z.string().trim().regex(FORMATO_TELEFONE, 'Telefone inválido');

/**
 * Sem caractere de controle (Cc), de formatação invisível (Cf: zero-width, bidi, BOM) nem separador
 * de linha ou parágrafo: o texto vai a e-mail, PDF e tela.
 */
export const SEM_CONTROLE = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u;

/**
 * O mesmo recorte para o contrato, numa classe explícita que validadores JSON Schema sem suporte a
 * `\p{...}` entendem (Cc, os Cf do plano básico, U+2028 e U+2029). O refine do Zod é o completo.
 */
export const SEM_CONTROLE_NO_CONTRATO =
  '^[^\\u0000-\\u001F\\u007F-\\u009F\\u00AD\\u0600-\\u0605\\u061C\\u06DD\\u070F\\u0890-\\u0891\\u08E2\\u180E' +
  '\\u200B-\\u200F\\u2028-\\u202E\\u2060-\\u2064\\u2066-\\u206F\\uFEFF\\uFFF9-\\uFFFB]*$';

/** Texto curto de cadastro (nome, endereço): aparado, não vazio, sem controle, com teto. */
export function textoDeCadastro(tamanhoMaximo: number): z.ZodString {
  return z
    .string()
    .trim()
    .min(1)
    .max(tamanhoMaximo)
    .refine((valor) => SEM_CONTROLE.test(valor), 'Caractere de controle ou invisível não é aceito')
    .meta({ pattern: SEM_CONTROLE_NO_CONTRATO });
}
