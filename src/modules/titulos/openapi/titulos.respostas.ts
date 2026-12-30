import { z } from 'zod';
import { ArquivoSchema } from '../../arquivos/openapi/arquivos.respostas.js';
import { TIPOS_DE_ANEXO } from '../../../domain/titulos/anexos-do-titulo.js';
import { SITUACOES_DA_APROVACAO } from '../../../domain/aprovacoes/situacao-da-aprovacao.js';
import { ACOES_DA_BAIXA_NO_PAINEL } from '../../../domain/titulos/acoes-da-baixa.js';
import { ACOES_DA_PARCELA_NO_PAINEL } from '../../../domain/titulos/acoes-da-parcela.js';
import { ACOES_DO_TITULO_NO_PAINEL } from '../../../domain/titulos/acoes-do-titulo.js';
import { TIPOS_DE_LINHA_DIGITAVEL } from '../../../domain/titulos/dados-da-linha.js';
import { STATUS_DA_PARCELA } from '../../../domain/titulos/parcela.maquina.js';
import { MODOS_DO_RATEIO } from '../../../domain/titulos/rateio.js';
import { STATUS_DO_TITULO, TIPOS_DO_TITULO } from '../../../domain/titulos/titulo.maquina.js';
import type { LeituraDeLinhaDto, TituloComALinhaDto } from '../mappers/leitura-de-linha.mapper.js';
import type { ParcelaDaAgendaDto } from '../mappers/parcela.mapper.js';
import type {
  ResumoDoTituloDto,
  TotaisDoTipoDto,
  TotaisDosTitulosDto,
} from '../mappers/resumo-do-titulo.mapper.js';
import type {
  AnexoDoTituloDto,
  AprovacaoDoTituloDto,
  BaixaDoTituloDto,
  DetalhesDaDuplicidade,
  EncargosDaParcelaDto,
  ExcessoDaParcelaDto,
  LinhaDoRateioDto,
  NotaFiscalDoTituloDto,
  ParcelaDto,
  TituloDto,
} from '../mappers/titulo.mapper.js';

// Respostas de /titulos para o contrato. O `satisfies` quebra a compilação se o mapper passar a
// devolver um campo obrigatório que o contrato não descreve.

const DinheiroRespostaSchema = z
  .string()
  .meta({ pattern: '^(0|[1-9]\\d{0,12})\\.\\d{2}$' })
  .describe('String decimal sem sinal com 2 casas (ex.: "1500.00")');

const PercentualRespostaSchema = z
  .string()
  .meta({ pattern: '^(0|[1-9]\\d{0,2})\\.\\d{4}$' })
  .describe('Percentual com 4 casas (ex.: "66.6667")');

const EncargosDaParcelaSchema = z.object({
  multa: PercentualRespostaSchema,
  jurosAoMes: PercentualRespostaSchema,
  desconto: DinheiroRespostaSchema.describe('Desconto em valor fixo da parcela ("0.00" = sem desconto)'),
  descontoAte: z.iso.date().nullable(),
}) satisfies z.ZodType<EncargosDaParcelaDto>;

const ExcessoDaParcelaSchema = z.object({
  tetoAprovado: DinheiroRespostaSchema.nullable().describe(
    'Maior teto aprovado que ainda vale para a soma de multa e juros das baixas da parcela, já contando o ' +
      'que foi pago; null se nenhum. O limite da baixa é o maior entre ele e o limite sem aprovação, nunca a ' +
      'soma',
  ),
  pendente: z
    .object({ solicitacaoId: z.uuid(), teto: DinheiroRespostaSchema })
    .nullable()
    .describe('Pedido de excesso de multa e juros que aguarda decisão; ainda não muda o limite'),
}) satisfies z.ZodType<ExcessoDaParcelaDto>;

const ParcelaSchema = z.object({
  id: z.uuid(),
  numero: z.number().int().describe('1 a N pela ordem do vencimento'),
  valor: DinheiroRespostaSchema,
  valorBaixado: DinheiroRespostaSchema.describe('Principal baixado'),
  saldo: DinheiroRespostaSchema.describe('valor − valorBaixado; "0.00" na cancelada'),
  vencimento: z.iso.date(),
  vencida: z.boolean().describe('Aberta ou parcial com vencimento antes de hoje (fuso da empresa)'),
  dataProgramada: z.iso.date().nullable(),
  contaPrevistaId: z.uuid().nullable(),
  status: z.enum(STATUS_DA_PARCELA),
  encargos: EncargosDaParcelaSchema,
  excesso: ExcessoDaParcelaSchema,
  versao: z.number().int(),
}) satisfies z.ZodType<ParcelaDto>;

const BaixaDoTituloSchema = z.object({
  id: z
    .uuid()
    .describe(
      'Id da movimentação no livro: é o movimentacaoId de POST /titulos/{id}/anexos e de anexos[]. ' +
        'Repete-se quando a mesma baixa pagou mais de uma parcela do título; a linha é id + parcelaId',
    ),
  parcelaId: z.uuid(),
  contaId: z.uuid(),
  dataEfetiva: z.iso.date(),
  valorPago: DinheiroRespostaSchema.describe(
    'principal + multa + juros − desconto: o que a baixa pagou desta parcela, não o valor da movimentação',
  ),
  principal: DinheiroRespostaSchema.describe('Só ele abate a parcela'),
  multa: DinheiroRespostaSchema,
  juros: DinheiroRespostaSchema,
  desconto: DinheiroRespostaSchema,
  valorDaMovimentacao: DinheiroRespostaSchema.describe(
    'O total que a movimentação lançou na conta, com as outras parcelas e os outros títulos que ela pagou',
  ),
  pagouOutrosTitulos: z
    .boolean()
    .describe('true = a mesma movimentação pagou parcela de outro título; o estorno desfaz todos juntos'),
  estornada: z.boolean().describe('A baixa foi desfeita: não conta no valorBaixado, mas aceita comprovante'),
  conciliada: z
    .boolean()
    .describe('A movimentação está numa conciliação ativa: não se estorna até a conciliação ser desfeita'),
  acoesPermitidas: z
    .array(z.enum(ACOES_DA_BAIXA_NO_PAINEL))
    .describe(
      'anexar_comprovante (titulos.editar e baixas.registrar, título não cancelado; vale para anexar e ' +
        'tirar) e estornar (baixas.estornar e titulos.ver, baixa não estornada nem conciliada: POST ' +
        '/movimentacoes/{id}/estornar, que desfaz a movimentação inteira)',
    ),
}) satisfies z.ZodType<BaixaDoTituloDto>;

const LinhaDoRateioSchema = z.object({
  categoriaId: z.uuid(),
  centroDeCustoId: z.uuid().nullable(),
  valor: DinheiroRespostaSchema,
  percentual: PercentualRespostaSchema.nullable().describe('Nulo no rateio por valor'),
}) satisfies z.ZodType<LinhaDoRateioDto>;

const AnexoDoTituloSchema = z.object({
  id: z.uuid().describe('Id do anexo (DELETE /titulos/{id}/anexos/{anexoId} desvincula)'),
  tipo: z.enum(TIPOS_DE_ANEXO),
  arquivo: ArquivoSchema,
  movimentacaoId: z
    .uuid()
    .nullable()
    .describe(
      'A baixa (baixas[].id) que o comprovante prova; null no anexo comum. Preenchido, desvincular exige ' +
        'também baixas.registrar',
    ),
  vinculadoEm: z.iso.datetime(),
  vinculadoPor: z.uuid(),
}) satisfies z.ZodType<AnexoDoTituloDto>;

const NotaFiscalDoTituloSchema = z.object({
  numero: z.string(),
  emitidaEm: z.iso.date(),
  codigoVerificacao: z.string().nullable(),
  link: z.string().nullable(),
  pdfArquivoId: z.uuid().nullable(),
  xmlArquivoId: z.uuid().nullable(),
  registradaEm: z.iso.datetime().describe('Primeiro registro da nota (não muda nas correções)'),
  atualizadaEm: z.iso.datetime().describe('Última gravação da nota (o registro ou a última correção)'),
  registradaPor: z.uuid().describe('Quem registrou ou corrigiu por último (o autor da atualizadaEm)'),
  versao: z.number().int().describe('Versão da nota (mande-a no PUT para corrigir)'),
}) satisfies z.ZodType<NotaFiscalDoTituloDto>;

const AprovacaoDoTituloSchema = z.object({
  situacao: z.enum(SITUACOES_DA_APROVACAO),
  regra: z
    .object({ id: z.uuid(), nome: z.string() })
    .describe('A regra como era ao abrir a aprovação (mudá-la depois não muda aqui)'),
  nivelAtual: z.number().int().meta({ minimum: 1 }).describe('Nível em que a aprovação está ou terminou'),
  quantidadeDeNiveis: z.number().int().meta({ minimum: 1 }),
  abertaEm: z.iso.datetime(),
}) satisfies z.ZodType<AprovacaoDoTituloDto>;

/** O aviso da D60 (g), o mesmo no título, na lista e na agenda. */
const CadastroAlteradoSchema = z
  .boolean()
  .describe(
    'true = nome, documento ou dados bancários da pessoa mudaram depois da primeira aprovação: confira ' +
      'antes de pagar. Só avisa, não bloqueia. Sempre false fora do título a pagar, aberto e aprovado',
  );

export const TituloSchema = z.object({
  id: z.uuid(),
  tipo: z.enum(TIPOS_DO_TITULO),
  status: z.enum(STATUS_DO_TITULO),
  pessoa: z.object({ id: z.uuid(), nome: z.string() }),
  descricao: z.string(),
  documentoNumero: z.string().nullable(),
  linhaDigitavel: z.string().nullable().describe('Só dígitos (47 bancário, 48 arrecadação)'),
  competencia: z.string().meta({ pattern: '^\\d{4}-(0[1-9]|1[0-2])$' }).describe('"AAAA-MM"'),
  valorTotal: DinheiroRespostaSchema,
  valorBaixado: DinheiroRespostaSchema,
  saldo: DinheiroRespostaSchema,
  parcelas: z.array(ParcelaSchema).describe('Canceladas inclusive, por número'),
  baixas: z
    .array(BaixaDoTituloSchema)
    .describe(
      'O que cada baixa pagou de cada parcela, por dataEfetiva e id. Inclui as estornadas e as de parcela ' +
        'cancelada; o estorno em si não aparece',
    ),
  rateio: z.object({ modo: z.enum(MODOS_DO_RATEIO), linhas: z.array(LinhaDoRateioSchema) }),
  anexos: z
    .array(AnexoDoTituloSchema)
    .describe('Anexos ativos (desvinculados não aparecem), pela ordem do vínculo'),
  notaFiscal: NotaFiscalDoTituloSchema.nullable().describe(
    'null sem nota; visível com titulos.ver, mesmo sem o módulo fiscal',
  ),
  aprovacao: AprovacaoDoTituloSchema.nullable().describe(
    'A última solicitação de aprovação enquanto vale; null se nunca houve, se foi dispensada, se o título ' +
      'foi cancelado ou se uma alteração posterior desfez a aprovação',
  ),
  aprovadoEm: z.iso.datetime().nullable(),
  cadastroAlterado: CadastroAlteradoSchema,
  canceladoMotivo: z.string().nullable(),
  criadoPor: z.uuid(),
  criadoEm: z.iso.datetime(),
  versao: z.number().int(),
  acoesPermitidas: z
    .array(z.enum(ACOES_DO_TITULO_NO_PAINEL))
    .describe(
      'editar (titulos.editar, sem baixa), reenviar (rejeitado), cancelar (titulos.cancelar, sem baixa), ' +
        'anexar (titulos.editar, não cancelado; vale para desvincular; comprovante de baixa exige também ' +
        'baixas.registrar), registrar_nota_fiscal ' +
        '(fiscal.registrar com o módulo fiscal, não cancelado) e reaplicar_aprovacao ' +
        '(aprovacoes.configurar com o módulo aprovacoes, aguardando aprovação)',
    ),
}) satisfies z.ZodType<TituloDto>;

/** `detalhes` do 422 `possivel_duplicidade` (documentado na descrição da rota). */
export const DetalhesDaDuplicidadeSchema = z.object({
  existentes: z.array(
    z.object({
      tituloId: z.uuid(),
      parcelaId: z.uuid(),
      numero: z.number().int(),
      valor: DinheiroRespostaSchema,
      vencimento: z.iso.date(),
      statusDoTitulo: z.enum(STATUS_DO_TITULO),
      criadoEm: z.iso.datetime(),
      descricao: z.string().optional(),
      documentoNumero: z.string().nullable().optional(),
    }),
  ),
  haMais: z.boolean(),
}) satisfies z.ZodType<DetalhesDaDuplicidade>;

const PessoaDoTituloSchema = z.object({ id: z.uuid(), nome: z.string() });

const AcoesDoTituloSchema = z
  .array(z.enum(ACOES_DO_TITULO_NO_PAINEL))
  .describe(
    'editar (titulos.editar, sem baixa), reenviar (rejeitado), cancelar (titulos.cancelar, sem baixa), ' +
      'anexar (titulos.editar, não cancelado; vale para desvincular; comprovante de baixa exige também ' +
      'baixas.registrar), registrar_nota_fiscal ' +
      '(fiscal.registrar com o módulo fiscal, não cancelado) e reaplicar_aprovacao ' +
      '(aprovacoes.configurar com o módulo aprovacoes, aguardando aprovação)',
  );

/** Um título na lista (GET /titulos). */
export const ResumoDoTituloSchema = z.object({
  id: z.uuid(),
  tipo: z.enum(TIPOS_DO_TITULO),
  status: z.enum(STATUS_DO_TITULO),
  pessoa: PessoaDoTituloSchema,
  descricao: z.string(),
  documentoNumero: z.string().nullable(),
  competencia: z.string().meta({ pattern: '^\\d{4}-(0[1-9]|1[0-2])$' }).describe('"AAAA-MM"'),
  valorTotal: DinheiroRespostaSchema.describe('Do título inteiro (o filtro de período não recorta)'),
  valorBaixado: DinheiroRespostaSchema.describe('Principal baixado das parcelas (não é o valor pago)'),
  saldo: DinheiroRespostaSchema.describe('Valor menos o baixado das parcelas não canceladas'),
  quantidadeDeParcelas: z
    .number()
    .int()
    .describe('Parcelas não canceladas; no título cancelado, todas as dele'),
  parcelasLiquidadas: z.number().int(),
  proximoVencimento: z.iso
    .date()
    .nullable()
    .describe('Menor vencimento entre as parcelas aberta e parcial (pode ser passado); null sem elas'),
  vencido: z.boolean().describe('Alguma parcela aberta ou parcial venceu antes de hoje (fuso da empresa)'),
  cadastroAlterado: CadastroAlteradoSchema,
  criadoEm: z.iso.datetime(),
  versao: z.number().int(),
  acoesPermitidas: AcoesDoTituloSchema,
}) satisfies z.ZodType<ResumoDoTituloDto>;

/** Somas podem passar dos 13 dígitos de um valor: o padrão não limita o tamanho. */
const SomaRespostaSchema = z
  .string()
  .meta({ pattern: '^\\d+\\.\\d{2}$' })
  .describe('Soma em string decimal sem sinal com 2 casas, sem limite de dígitos (ex.: "19999999999999.98")');

const TotaisDoTipoSchema = z.object({
  quantidade: z.number().int().describe('Títulos que passam nos filtros'),
  valorTotal: SomaRespostaSchema.describe(
    'Soma do valor dos títulos inteiros (cancelados inclusive, se filtrados)',
  ),
  valorBaixado: SomaRespostaSchema.describe('Principal baixado (não é o valor pago)'),
  saldo: SomaRespostaSchema.describe('Valor menos o baixado das parcelas não canceladas'),
  saldoVencido: SomaRespostaSchema.describe('Saldo só das parcelas aberta e parcial vencidas antes de hoje'),
}) satisfies z.ZodType<TotaisDoTipoDto>;

/** GET /titulos/totais. */
export const TotaisDosTitulosSchema = z.object({
  pagar: TotaisDoTipoSchema,
  receber: TotaisDoTipoSchema,
}) satisfies z.ZodType<TotaisDosTitulosDto>;

/** Uma parcela na agenda (GET /parcelas). */
export const ParcelaDaAgendaSchema = z.object({
  id: z.uuid(),
  numero: z.number().int(),
  valor: DinheiroRespostaSchema,
  valorBaixado: DinheiroRespostaSchema.describe('Principal baixado'),
  saldo: DinheiroRespostaSchema.describe('valor − valorBaixado; "0.00" na cancelada'),
  vencimento: z.iso.date(),
  vencida: z.boolean().describe('Aberta ou parcial com vencimento antes de hoje (fuso da empresa)'),
  dataProgramada: z.iso.date().nullable(),
  dataPrevista: z.iso.date().describe('dataProgramada ou, sem ela, o vencimento'),
  contaPrevistaId: z.uuid().nullable(),
  status: z.enum(STATUS_DA_PARCELA),
  versao: z.number().int().describe('A da parcela, para agendar; para baixar, use titulo.versao'),
  titulo: z.object({
    id: z.uuid(),
    tipo: z.enum(TIPOS_DO_TITULO),
    status: z.enum(STATUS_DO_TITULO),
    descricao: z.string(),
    documentoNumero: z.string().nullable(),
    pessoa: PessoaDoTituloSchema,
    quantidadeDeParcelas: z
      .number()
      .int()
      .describe('Parcelas não canceladas do título; no título cancelado, todas as dele'),
    cadastroAlterado: CadastroAlteradoSchema,
    versao: z.number().int().describe('A do título: mande-a para baixar as parcelas dele'),
  }),
  acoesPermitidas: z
    .array(z.enum(ACOES_DA_PARCELA_NO_PAINEL))
    .describe(
      'agendar (titulos.editar; parcela aberta ou parcial de título aguardando aprovação, aberto ou rejeitado); ' +
        'baixar (baixas.registrar; parcela aberta ou parcial de título aberto: POST /titulos/{id}/baixas ' +
        'ou, várias de uma vez, POST /baixas)',
    ),
}) satisfies z.ZodType<ParcelaDaAgendaDto>;

const TituloComALinhaSchema = z.object({
  id: z.uuid(),
  tipo: z.enum(TIPOS_DO_TITULO),
  status: z.enum(STATUS_DO_TITULO),
  descricao: z.string(),
  documentoNumero: z.string().nullable(),
  valorTotal: DinheiroRespostaSchema,
}) satisfies z.ZodType<TituloComALinhaDto>;

/** POST /titulos/ler-linha-digitavel (S4.9, D59 b). */
export const LeituraDeLinhaSchema = z.object({
  tipo: z.enum(TIPOS_DE_LINHA_DIGITAVEL),
  banco: z
    .string()
    .meta({ pattern: '^\\d{3}$' })
    .nullable()
    .describe('Código COMPE do banco (3 dígitos, sem o nome); null na arrecadação'),
  valor: DinheiroRespostaSchema.nullable().describe(
    'null quando o boleto não traz valor (zero, ou identificador de referência na arrecadação)',
  ),
  vencimento: z.iso
    .date()
    .nullable()
    .describe('Do fator de vencimento, no ciclo do "hoje" da empresa; null no fator 0000 e na arrecadação'),
  linhaDigitavel: z
    .string()
    .meta({ pattern: '^(\\d{47}|\\d{48})$' })
    .describe('Forma canônica: só dígitos, 47 bancário ou 48 arrecadação (o código de barras vira a linha)'),
  tituloExistente: TituloComALinhaSchema.nullable().describe(
    'Título não cancelado da empresa ativa que já usa a linha (criar outro com ela dá 409 ' +
      'linha_digitavel_duplicada, RN-07a); null se nenhum',
  ),
}) satisfies z.ZodType<LeituraDeLinhaDto>;
