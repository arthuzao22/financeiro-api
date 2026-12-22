import { z } from 'zod';
import { AVISOS_DA_REGRA } from '../../../domain/aprovacoes/avisos-da-regra.js';
import { PAPEIS } from '../../../domain/permissoes/catalogo.js';
import { TIPOS_DO_TITULO } from '../../../domain/titulos/titulo.maquina.js';
import { ACOES_DA_REGRA, type RegraDeAprovacaoDto } from '../mappers/regra-de-aprovacao.mapper.js';

// Resposta de /aprovacoes/regras para o contrato. O `satisfies` quebra a compilação se o mapper
// passar a devolver um campo obrigatório que o contrato não descreve.

const ItemComNomeSchema = z.object({ id: z.uuid(), nome: z.string() });

const NivelDaRegraSchema = z.object({
  ordem: z.number().int().describe('1..n'),
  aprovacoesMinimas: z.number().int().meta({ minimum: 1 }),
  papel: z.enum(PAPEIS).nullable().describe('null quando o nível é por pessoas'),
  usuarios: z
    .array(
      z.object({ id: z.uuid(), nome: z.string().nullable().describe('null enquanto a pessoa é convidada') }),
    )
    .describe('Vazia quando o nível é por papel'),
});

export const RegraDeAprovacaoSchema = z.object({
  id: z.uuid(),
  nome: z.string(),
  prioridade: z.number().int(),
  ativo: z.boolean(),
  tipoTitulo: z.enum(TIPOS_DO_TITULO).describe('Hoje sempre pagar'),
  valorMinimo: z.string().nullable().describe('String decimal; null = sem mínimo'),
  valorMaximo: z.string().nullable().describe('String decimal; null = sem máximo'),
  categorias: z.array(ItemComNomeSchema).describe('Vazia = qualquer categoria'),
  centrosDeCusto: z.array(ItemComNomeSchema).describe('Vazia = qualquer centro'),
  niveis: z.array(NivelDaRegraSchema).describe('Em ordem crescente'),
  avisos: z
    .array(
      z.object({
        codigo: z.enum(AVISOS_DA_REGRA),
        nivel: z.number().int().describe('Ordem do primeiro nível que não se cumpre'),
      }),
    )
    .describe(
      'Calculados na hora: hoje não há gente suficiente (vínculo e usuário ativos, com titulos.aprovar) ' +
        'para cumprir os níveis até este com pessoas diferentes. Não impedem salvar',
    ),
  versao: z.number().int().describe('Enviada de volta no PATCH (trava otimista)'),
  acoesPermitidas: z.array(z.enum(ACOES_DA_REGRA)).describe('desativar e ativar são o PATCH com ativo'),
}) satisfies z.ZodType<RegraDeAprovacaoDto>;
