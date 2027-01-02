import { z } from 'zod';
import {
  COMPETENCIAS_DA_RECORRENCIA,
  type CompetenciaDaRecorrencia,
} from '../../../domain/recorrencias/competencia-da-recorrencia.js';
import { FREQUENCIAS } from '../../../domain/recorrencias/montador-de-frequencia.js';
import type { PedidoDeRecorrencia } from '../../../domain/recorrencias/recorrencia-nova.js';
import { TIPOS_DO_TITULO, type TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import {
  DataDeNegocioSchema,
  DinheiroSchema,
  UuidSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import {
  AntecedenciaSchema,
  DESCRICAO_DA_ANTECEDENCIA,
  DESCRICAO_DAS_OCORRENCIAS,
  DESCRICAO_DO_DIA,
  DESCRICAO_DO_FIM,
  DescricaoSchema,
  DiaDeReferenciaSchema,
  EncargosSchema,
  IntervaloSchema,
  OcorrenciasMaxSchema,
  RateioSchema,
} from './campos-da-recorrencia.js';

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
  diaDeReferencia: DiaDeReferenciaSchema.nullable().default(null).describe(DESCRICAO_DO_DIA),
  inicio: DataDeNegocioSchema.describe('O 1º vencimento: de hoje (fuso da empresa) até 5 anos à frente'),
  fim: DataDeNegocioSchema.nullable().default(null).describe(DESCRICAO_DO_FIM),
  ocorrenciasMax: OcorrenciasMaxSchema.nullable().default(null).describe(DESCRICAO_DAS_OCORRENCIAS),
  antecedenciaDias: AntecedenciaSchema.default(0).describe(DESCRICAO_DA_ANTECEDENCIA),
};

export class CriarRecorrenciaValidator extends ValidadorEntrada<EntradaCriarRecorrencia> {
  protected readonly schema = z
    .object({
      tipo: z.enum(TIPOS_DO_TITULO),
      pessoaId: UuidSchema.describe('Pessoa ativa da empresa (cliente ou fornecedor)'),
      descricao: DescricaoSchema,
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
