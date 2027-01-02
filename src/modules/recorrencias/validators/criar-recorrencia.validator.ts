import { z } from 'zod';
import {
  COMPETENCIAS_DA_RECORRENCIA,
  type CompetenciaDaRecorrencia,
} from '../../../domain/recorrencias/competencia-da-recorrencia.js';
import { MAXIMO_DE_DIAS_DO_DESCONTO } from '../../../domain/recorrencias/encargos-da-recorrencia.js';
import { MAXIMO_DE_OCORRENCIAS } from '../../../domain/recorrencias/fim-da-recorrencia.js';
import { FREQUENCIAS, UNIDADES_DA_RECORRENCIA } from '../../../domain/recorrencias/montador-de-frequencia.js';
import {
  MAXIMO_DE_ANTECEDENCIA,
  type PedidoDeRecorrencia,
} from '../../../domain/recorrencias/recorrencia-nova.js';
import { MAXIMO_DE_LINHAS_DO_RATEIO } from '../../../domain/titulos/rateio.js';
import { TIPOS_DO_TITULO, type TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { MAIOR_DIA } from '../../../domain/valores/data-de-negocio.js';
import {
  DataDeNegocioSchema,
  DinheiroSchema,
  PercentualSchema,
  TAMANHO_MAXIMO_DESCRICAO,
  textoDeCadastro,
  UuidSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

const LinhaDoRateioSchema = z
  .object({
    categoriaId: UuidSchema.describe('Categoria analítica e ativa da empresa'),
    centroDeCustoId: UuidSchema.nullable().default(null).describe('Centro de custo ativo da empresa'),
    percentual: PercentualSchema,
  })
  .strict();

const RateioSchema = z
  .array(LinhaDoRateioSchema)
  .min(1)
  .max(MAXIMO_DE_LINHAS_DO_RATEIO)
  .describe('Só em percentual, somando 100; cada linha precisa dar ao menos 1 centavo no valor');

const EncargosSchema = z
  .object({
    multa: PercentualSchema.describe('Multa % (0 a 100), uma vez, sobre o principal pago em atraso'),
    jurosAoMes: PercentualSchema.describe('Juros simples % ao mês (0 a 100), pró-rata por dia'),
    desconto: DinheiroSchema.optional().describe('Desconto em valor fixo, menor que o valor'),
    descontoDias: z
      .number()
      .int()
      .min(0)
      .max(MAXIMO_DE_DIAS_DO_DESCONTO)
      .optional()
      .describe(
        'Dias antes do vencimento em que o desconto acaba (0 = no vencimento); só com desconto e até antecedenciaDias',
      ),
  })
  .strict()
  .describe('Copiados para cada título gerado');

const IntervaloSchema = z
  .object({
    unidade: z.enum(UNIDADES_DA_RECORRENCIA),
    quantidade: z
      .number()
      .int()
      .min(1)
      .describe('dias: 1 a 365; semanas: 1 a 52; meses: 1 a 60 (422 recorrencia_invalida)'),
  })
  .strict()
  .describe('A cada quanto vence; obrigatório na personalizada, e só nela');

/** `POST /recorrencias` (D117); as combinações entre os campos são do domínio (422). */
export interface EntradaCriarRecorrencia extends PedidoDeRecorrencia {
  readonly tipo: TipoDoTitulo;
  readonly pessoaId: string;
  readonly descricao: string;
  readonly contaPrevistaId: string | null;
  readonly competencia: CompetenciaDaRecorrencia;
}

const CamposDasDatas = {
  frequencia: z.enum(FREQUENCIAS),
  intervalo: IntervaloSchema.nullable().default(null),
  diaDeReferencia: z
    .number()
    .int()
    .min(1)
    .max(MAIOR_DIA)
    .nullable()
    .default(null)
    .describe('Só em meses; sem ele, o dia do início. Diferente do dia do início só se ele é o fim do mês'),
  inicio: DataDeNegocioSchema.describe('O 1º vencimento: de hoje (fuso da empresa) até 5 anos à frente'),
  fim: DataDeNegocioSchema.nullable().default(null).describe('Último vencimento possível, inclusive'),
  ocorrenciasMax: z
    .number()
    .int()
    .min(1)
    .max(MAXIMO_DE_OCORRENCIAS)
    .nullable()
    .default(null)
    .describe('Quantos títulos gerar; nunca junto com fim'),
  antecedenciaDias: z
    .number()
    .int()
    .min(0)
    .max(MAXIMO_DE_ANTECEDENCIA)
    .default(0)
    .describe('Quantos dias antes do vencimento o título é gerado'),
};

export class CriarRecorrenciaValidator extends ValidadorEntrada<EntradaCriarRecorrencia> {
  protected readonly schema = z
    .object({
      tipo: z.enum(TIPOS_DO_TITULO),
      pessoaId: UuidSchema.describe('Pessoa ativa da empresa (cliente ou fornecedor)'),
      descricao: textoDeCadastro(TAMANHO_MAXIMO_DESCRICAO),
      contaPrevistaId: UuidSchema.nullable().default(null).describe('Conta financeira ativa da empresa'),
      competencia: z
        .enum(COMPETENCIAS_DA_RECORRENCIA)
        .default('mes_do_vencimento')
        .describe('O mês da DRE de cada título gerado'),
      rateio: RateioSchema,
      encargos: EncargosSchema.nullable().default(null),
      valor: DinheiroSchema.describe('O valor de cada título, desde o início'),
      ...CamposDasDatas,
    })
    .strict();
}
