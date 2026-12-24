import { z } from 'zod';
import { STATUS_DA_SOLICITACAO } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import { PAPEIS } from '../../../domain/permissoes/catalogo.js';
import type { SolicitacaoDoHistoricoDto } from '../mappers/historico-de-aprovacao.mapper.js';
import { ACOES_DA_SOLICITACAO_NO_PAINEL } from '../mappers/solicitacao-de-aprovacao.mapper.js';
import { MOTIVOS_DA_SOLICITACAO } from '../repositories/solicitacoes.repository.js';
import { ExcessoSchema } from './excesso.respostas.js';

// Resposta de /titulos/:id/aprovacoes para o contrato. O `satisfies` quebra a compilação se o mapper
// passar a devolver um campo obrigatório que o contrato não descreve.

const PessoaSchema = z.object({
  id: z.uuid(),
  nome: z.string().nullable().describe('null quando a empresa não enxerga a pessoa (só convidada)'),
});

const NivelSchema = z.object({
  ordem: z.number().int().describe('1..n'),
  aprovacoesMinimas: z.number().int(),
  papel: z.enum(PAPEIS).nullable().describe('null quando o nível é por pessoas'),
  usuarios: z.array(PessoaSchema).describe('Vazia quando o nível é por papel'),
});

const DecisaoSchema = z.object({
  nivel: z.number().int().describe('Nível em que a decisão contou'),
  pessoa: PessoaSchema,
  decisao: z.enum(['aprovar', 'rejeitar']),
  justificativa: z.string().nullable().describe('null na aprovação'),
  decididaEm: z.iso.datetime(),
});

export const SolicitacaoDoHistoricoSchema = z.object({
  id: z.uuid().describe('Da solicitação: é o :id de aprovar e rejeitar'),
  versao: z.number().int().describe('Da solicitação'),
  numero: z.number().int().describe('1 na primeira solicitação do título'),
  status: z.enum(STATUS_DA_SOLICITACAO),
  motivo: z.enum(MOTIVOS_DA_SOLICITACAO).describe('Por que a solicitação abriu'),
  regra: z
    .object({ id: z.uuid(), nome: z.string() })
    .nullable()
    .describe('A regra como era ao abrir; null na dispensa em que nenhuma regra se aplicava'),
  nivelAtual: z.number().int().nullable().describe('Onde está ou parou; null sem regra'),
  niveis: z.array(NivelSchema).describe('Da regra como era ao abrir; vazia sem regra'),
  decisoes: z.array(DecisaoSchema).describe('Na ordem em que saíram'),
  abertaEm: z.iso.datetime(),
  excesso: ExcessoSchema,
  acoesPermitidas: z
    .array(z.enum(ACOES_DA_SOLICITACAO_NO_PAINEL))
    .describe(
      'Só na pendente, e só se quem lê pode decidir agora (titulos.aprovar, módulo e RN-08; no excesso, também não ter pedido)',
    ),
}) satisfies z.ZodType<SolicitacaoDoHistoricoDto>;
