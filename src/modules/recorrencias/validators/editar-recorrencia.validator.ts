import { z } from 'zod';
import type { PedidoDeEdicaoDaRecorrencia } from '../../../domain/recorrencias/campos-da-edicao.js';
import { COMPETENCIAS_DA_RECORRENCIA } from '../../../domain/recorrencias/competencia-da-recorrencia.js';
import { FREQUENCIAS } from '../../../domain/recorrencias/montador-de-frequencia.js';
import {
  DataDeNegocioSchema,
  JustificativaSchema,
  UuidSchema,
  VersaoSchema,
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

/** `PATCH /recorrencias/:id` (D118): ausente não muda, nulo tira. `tipo` e `valor` não entram (400). */
export type EntradaEditarRecorrencia = PedidoDeEdicaoDaRecorrencia & {
  readonly versao: number;
  /** Aparada; exigida no service (422) a receber, ao diminuir o que o cliente vai dever (RN-17, D94, D121 f). */
  readonly justificativa?: string | undefined;
};

/** Os que não são campo da recorrência: sozinhos não editam nada. */
const SEM_EDICAO: ReadonlySet<string> = new Set(['versao', 'justificativa']);

function algumCampo(entrada: Readonly<Record<string, unknown>>, contexto: z.RefinementCtx): void {
  const editou = Object.entries(entrada).some(
    ([chave, valor]) => !SEM_EDICAO.has(chave) && valor !== undefined,
  );
  if (editou) return;
  contexto.addIssue({ code: 'custom', message: 'Envie ao menos um campo para alterar', path: [] });
}

const CamposDasDatas = {
  frequencia: z.enum(FREQUENCIAS).optional(),
  intervalo: IntervaloSchema.nullable()
    .optional()
    .describe('Ao sair da personalizada, envie null; ao entrar nela, o intervalo'),
  diaDeReferencia: DiaDeReferenciaSchema.nullable()
    .optional()
    .describe(`${DESCRICAO_DO_DIA}; null volta ao dia do início`),
  inicio: DataDeNegocioSchema.optional().describe(
    'De hoje (fuso da empresa) até 5 anos à frente; a próxima data passa a ser ele',
  ),
  fim: DataDeNegocioSchema.nullable().optional().describe(`${DESCRICAO_DO_FIM}; null tira`),
  ocorrenciasMax: OcorrenciasMaxSchema.nullable()
    .optional()
    .describe(`${DESCRICAO_DAS_OCORRENCIAS}; conta os já gerados; null tira`),
  antecedenciaDias: AntecedenciaSchema.optional().describe(DESCRICAO_DA_ANTECEDENCIA),
};

export class EditarRecorrenciaValidator extends ValidadorEntrada<EntradaEditarRecorrencia> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida da recorrência (409 estado_alterado se mudou)'),
      pessoaId: UuidSchema.optional().describe('Nova pessoa: precisa ser ativa da empresa'),
      descricao: DescricaoSchema.optional(),
      contaPrevistaId: UuidSchema.nullable().optional().describe('Conta ativa da empresa; null tira'),
      competencia: z.enum(COMPETENCIAS_DA_RECORRENCIA).optional(),
      rateio: RateioSchema.optional().describe('Substitui o rateio inteiro; em percentual, somando 100'),
      encargos: EncargosSchema.nullable().optional().describe('Substitui todos; null zera'),
      ...CamposDasDatas,
      justificativa: JustificativaSchema.describe(
        'Obrigatória (10 a 500) em recorrência a receber ao criar ou aumentar o desconto, dar mais prazo a ele, ' +
          'voltar o início para quando o valor era menor ou passar a próxima data por cima de datas vencidas (RN-17)',
      ),
    })
    .strict()
    .superRefine(algumCampo)
    .meta({ minProperties: 2 });
}
