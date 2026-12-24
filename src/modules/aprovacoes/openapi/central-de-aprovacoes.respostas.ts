import { z } from 'zod';
import { STATUS_DA_SOLICITACAO } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import { STATUS_DO_TITULO } from '../../../domain/titulos/titulo.maquina.js';
import {
  ACOES_DA_SOLICITACAO_NO_PAINEL,
  type SolicitacaoDeAprovacaoDto,
} from '../mappers/solicitacao-de-aprovacao.mapper.js';
import { MOTIVOS_DA_SOLICITACAO } from '../repositories/solicitacoes.repository.js';
import { ExcessoSchema } from './excesso.respostas.js';

// Resposta de /aprovacoes para o contrato. O `satisfies` quebra a compilação se o mapper passar a
// devolver um campo obrigatório que o contrato não descreve.

const ItemComNomeSchema = z.object({ id: z.uuid(), nome: z.string() });

const TituloDaSolicitacaoSchema = z.object({
  id: z.uuid(),
  descricao: z.string(),
  status: z.enum(STATUS_DO_TITULO),
  pessoa: ItemComNomeSchema,
  valorTotal: z.string().describe('String decimal; soma das parcelas não canceladas'),
  primeiroVencimento: z.iso.date().describe('O menor entre as parcelas não canceladas'),
});

export const SolicitacaoDeAprovacaoSchema = z.object({
  id: z.uuid().describe('Da solicitação: é o :id de aprovar e rejeitar'),
  versao: z.number().int().describe('Enviada de volta em aprovar e rejeitar (trava otimista)'),
  status: z.enum(STATUS_DA_SOLICITACAO),
  motivo: z.enum(MOTIVOS_DA_SOLICITACAO).describe('Por que a solicitação abriu'),
  regra: ItemComNomeSchema.describe('A regra como era ao abrir a solicitação'),
  nivelAtual: z.number().int().describe('Nível em decisão, a partir de 1'),
  quantidadeDeNiveis: z.number().int(),
  abertaEm: z.iso.datetime(),
  titulo: TituloDaSolicitacaoSchema,
  excesso: ExcessoSchema,
  acoesPermitidas: z
    .array(z.enum(ACOES_DA_SOLICITACAO_NO_PAINEL))
    .describe(
      'As duas se quem lê pode decidir agora (titulos.aprovar e a segregação da RN-08; no excesso, também não ter pedido); senão, vazia',
    ),
}) satisfies z.ZodType<SolicitacaoDeAprovacaoDto>;
