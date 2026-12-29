import { z } from 'zod';
import { type MapeamentoCsv, SEPARADORES_DO_CSV } from '../../../domain/extratos/csv/mapeamento-csv.js';
import { FORMATOS_DE_DATA } from '../../../domain/extratos/data-do-extrato.js';
import { textoDeCadastro } from '../../../shared/validators/schemas-comuns.js';

const MAXIMO_DO_NOME_DA_COLUNA = 100;
/** Com os tetos daqui, a maior config possível fica bem abaixo dos 16 KB da coluna. */
const MAXIMO_DE_COLUNAS_DA_DESCRICAO = 10;
const MAIOR_LINHA_DO_CABECALHO = 100;

const ColunaSchema = textoDeCadastro(MAXIMO_DO_NOME_DA_COLUNA);

const ValorSchema = z.discriminatedUnion('modo', [
  z
    .object({ modo: z.literal('com_sinal'), coluna: ColunaSchema })
    .strict()
    .describe('Uma coluna, com o sinal no próprio valor'),
  z
    .object({ modo: z.literal('com_dc'), coluna: ColunaSchema, colunaDaLetra: ColunaSchema })
    .strict()
    .describe('O valor numa coluna e a letra D ou C em outra'),
  z
    .object({
      modo: z.literal('debito_credito'),
      colunaDeDebito: ColunaSchema,
      colunaDeCredito: ColunaSchema,
    })
    .strict()
    .describe('Uma coluna para as saídas e outra para as entradas'),
]);

/** O `MapeamentoCsv` na entrada, na resposta e na leitura do banco: o jsonb também passa por aqui. */
export const ConfigDoMapeamentoSchema = z
  .object({
    separador: z.enum(SEPARADORES_DO_CSV).describe('Ponto e vírgula, vírgula, tabulação ou barra vertical'),
    decimal: z.enum(['virgula', 'ponto']).describe('O que separa os centavos'),
    formatoDaData: z.enum(FORMATOS_DE_DATA),
    linhaDoCabecalho: z
      .number()
      .int()
      .min(1)
      .max(MAIOR_LINHA_DO_CABECALHO)
      .describe('Linha do arquivo com os nomes das colunas, a partir de 1; o CSV precisa ter uma'),
    colunaDaData: ColunaSchema.describe('Nome igual ao do cabeçalho, inclusive maiúsculas e acentos'),
    colunasDaDescricao: z
      .array(ColunaSchema)
      .min(1)
      .max(MAXIMO_DE_COLUNAS_DA_DESCRICAO)
      .describe('Juntadas na ordem, com um espaço'),
    colunaDoDocumento: ColunaSchema.nullable(),
    valor: ValorSchema,
  })
  .strict() satisfies z.ZodType<MapeamentoCsv>;
