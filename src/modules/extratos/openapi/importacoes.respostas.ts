import { z } from 'zod';
import { SITUACOES_DA_CONTA } from '../../../domain/extratos/conta-do-arquivo.js';
import { ACOES_DA_IMPORTACAO, STATUS_DA_IMPORTACAO } from '../../../domain/extratos/importacao.maquina.js';
import { AVISOS_DO_ARQUIVO, AVISOS_DO_LANCAMENTO } from '../../../domain/extratos/leitor-de-extrato.js';
import type {
  ImportacaoConfirmadaDto,
  ImportacaoDesfeitaDto,
  ImportacaoDto,
  LinhaDaPreviaDto,
  PreviaDto,
} from '../mappers/importacao.mapper.js';
import { FORMATOS_DO_EXTRATO } from '../repositories/importacoes.repository.js';
import { MOTIVOS_NA_PREVIA, SITUACOES_NA_PREVIA } from '../repositories/linha-da-previa.js';
import { ConfigDoMapeamentoSchema } from '../validators/config-do-mapeamento.js';

const DinheiroComSinalSchema = z
  .string()
  .meta({ pattern: '^-?(0|[1-9]\\d*)\\.\\d{2}$' })
  .describe('String decimal com 2 casas; negativo é saída (ex.: "-1500.00")');

const ContagemSchema = z.number().int().min(0);

const ContaSchema = z
  .object({
    banco: z.string().nullable(),
    agencia: z.string().nullable(),
    numero: z.string(),
    tipo: z.string().nullable().describe('Como o banco escreveu (CHECKING, SAVINGS...)'),
  })
  .strict();

const FalhaSchema = z
  .object({
    codigo: z
      .string()
      .describe(
        'Por que o arquivo não serviu, em snake_case; trate código desconhecido com um texto geral. ' +
          'linhas_com_erro traz a lista em erros',
      ),
    erros: z
      .array(
        z
          .object({
            linha: z.number().int().describe('Linha do arquivo, a partir de 1'),
            posicao: z.number().int().describe('Ordem do lançamento no arquivo, a partir de 1'),
            codigo: z.string(),
            campo: z.string().nullable(),
          })
          .strict(),
      )
      .describe('Até 20. Nunca traz o conteúdo do arquivo'),
  })
  .strict();

const ContaDoArquivoSchema = z
  .object({
    situacao: z
      .enum(SITUACOES_DA_CONTA)
      .describe('diverge: o arquivo diz ser de outra conta; confirmar vai exigir o aceite (D98)'),
    lida: ContaSchema.nullable().describe('A conta de onde saíram as linhas; null se o arquivo não diz'),
    outras: z.array(ContaSchema).describe('Contas do mesmo arquivo que não foram lidas'),
  })
  .strict();

const SaldoInformadoSchema = z
  .object({
    valor: DinheiroComSinalSchema.describe('O saldo que o banco escreveu no arquivo'),
    data: z.iso.date(),
    calculado: DinheiroComSinalSchema.nullable().describe(
      'Saldo inicial da conta mais o extrato já importado e as linhas novas desta importação, até a data. ' +
        'null fora da pronta ou se a data é anterior ao corte da conta',
    ),
    diferenca: DinheiroComSinalSchema.nullable().describe('valor menos calculado. Só aviso: não bloqueia'),
  })
  .strict();

/** POST /importacoes. */
export const ImportacaoSchema = z
  .object({
    id: z.uuid(),
    contaId: z.uuid(),
    arquivoId: z.uuid(),
    formato: z.enum(FORMATOS_DO_EXTRATO),
    mapeamento: ConfigDoMapeamentoSchema.nullable().describe(
      'Só no csv: a cópia da config do modelo na hora de criar. Mudar o modelo depois não a muda',
    ),
    status: z.enum(STATUS_DA_IMPORTACAO).describe('Consulte de novo enquanto for processando'),
    falha: FalhaSchema.nullable().describe('Só em falhou'),
    contaDoArquivo: ContaDoArquivoSchema.nullable().describe('null até a leitura acabar'),
    saldoInformado: SaldoInformadoSchema.nullable().describe('null se o arquivo não traz'),
    avisos: z.array(z.enum(AVISOS_DO_ARQUIVO)),
    contadores: z
      .object({
        novas: ContagemSchema,
        jaImportadas: ContagemSchema,
        possiveisDuplicadas: ContagemSchema,
        ignoradas: ContagemSchema,
      })
      .strict()
      .describe('Da importação inteira, sem o filtro de situacao'),
    pendentes: ContagemSchema.describe(
      'Lançamentos que o banco ainda não efetivou: não entram e virão num extrato posterior',
    ),
    expiraEm: z.iso.datetime(),
    vencida: z.boolean().describe('Passou de expiraEm: não se confirma mais'),
    criadaPor: z.uuid(),
    criadaEm: z.iso.datetime(),
    versao: z.number().int(),
    acoesPermitidas: z.array(z.enum(ACOES_DA_IMPORTACAO)).describe('Só ofereça o que vier aqui'),
  })
  .strict() satisfies z.ZodType<ImportacaoDto>;

const LinhaSchema = z
  .object({
    id: z.uuid(),
    posicao: z.number().int().describe('Ordem no arquivo'),
    situacao: z.enum(SITUACOES_NA_PREVIA),
    motivo: z
      .enum(MOTIVOS_NA_PREVIA)
      .nullable()
      .describe('Por que é possível duplicada ou por que foi ignorada; null nas outras'),
    data: z.iso.date().nullable().describe('null só em ignorada'),
    valor: DinheiroComSinalSchema.nullable().describe('null só em ignorada'),
    descricao: z.string().describe('Como o banco escreveu, até 500 caracteres; pode ser vazia'),
    documento: z.string().nullable(),
    avisos: z.array(z.enum(AVISOS_DO_LANCAMENTO)),
  })
  .strict() satisfies z.ZodType<LinhaDaPreviaDto>;

/** GET /importacoes/:id. */
export const PreviaSchema = ImportacaoSchema.extend({
  linhas: z.array(LinhaSchema).describe('A página, na ordem do arquivo; vazia enquanto não há leitura'),
}).strict() satisfies z.ZodType<PreviaDto>;

/** POST /importacoes/:id/confirmar. */
export const ImportacaoConfirmadaSchema = ImportacaoSchema.extend({
  resultado: z
    .object({
      novas: ContagemSchema.describe('Entraram todas as novas da prévia'),
      duplicadasAceitas: ContagemSchema.describe('Possíveis duplicadas que entraram'),
      duplicadasRecusadas: ContagemSchema.describe('Possíveis duplicadas que ficaram de fora'),
    })
    .strict(),
}).strict() satisfies z.ZodType<ImportacaoConfirmadaDto>;

/** POST /importacoes/:id/desfazer. */
export const ImportacaoDesfeitaSchema = ImportacaoSchema.extend({
  linhasAnuladas: ContagemSchema.describe('Linhas que saíram do extrato'),
  reimportar: z
    .array(
      z
        .object({
          importacaoId: z.uuid(),
          arquivoId: z.uuid(),
          linhas: ContagemSchema.describe('Quantas linhas dela podem ter ficado de fora do extrato'),
        })
        .strict(),
    )
    .describe(
      'Outras importações confirmadas da conta com linhas que não entraram porque já estavam nesta: ' +
        'importe esses arquivos de novo. Vazia se não há nenhuma',
    ),
}).strict() satisfies z.ZodType<ImportacaoDesfeitaDto>;
