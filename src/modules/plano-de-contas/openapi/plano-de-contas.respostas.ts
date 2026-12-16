import { z } from 'zod';
import {
  SINAIS_DE_LINHA_DRE,
  TIPOS_DE_LINHA_DRE,
} from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import { FUNCOES_DE_CATEGORIA } from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import { NATUREZAS } from '../../../domain/plano-de-contas/natureza.js';
import { ACOES_DA_CATEGORIA, type CategoriaDto } from '../mappers/categoria.mapper.js';
import { ACOES_DA_LINHA_DRE, type LinhaDreDto } from '../mappers/linha-dre.mapper.js';

// Respostas de /categorias e /dre/estrutura para o contrato. O `satisfies` quebra a compilação se o
// mapper passar a devolver um campo obrigatório que o contrato não descreve.

const VERSAO = z.number().int().describe('Enviada de volta nas escritas (trava otimista)');

export const CategoriaSchema = z.object({
  id: z.uuid(),
  codigo: z.string(),
  nome: z.string(),
  paiId: z.uuid().nullable().describe('null na raiz'),
  nivel: z.number().int().describe('Profundidade na árvore (raiz = 1)'),
  natureza: z.enum(NATUREZAS),
  analitica: z.boolean().describe('Analítica recebe lançamentos; sintética só agrupa'),
  linhaDreId: z.uuid().nullable().describe('Linha soma da DRE; null na sintética e na patrimonial'),
  funcao: z
    .enum(FUNCOES_DE_CATEGORIA)
    .nullable()
    .describe('Papel fixo nos lançamentos automáticos (muda só por atribuir-funcao)'),
  ativo: z.boolean(),
  versao: VERSAO,
  acoesPermitidas: z
    .array(z.enum(ACOES_DA_CATEGORIA))
    .describe('Pela situação (atribuir_funcao só na analítica ativa); vazia sem cadastros.gerenciar'),
}) satisfies z.ZodType<CategoriaDto>;

export const LinhaDreSchema = z.object({
  id: z.uuid(),
  codigo: z.string(),
  nome: z.string(),
  ordem: z.number().int().describe('Posição na DRE, única entre as linhas da empresa'),
  tipo: z.enum(TIPOS_DE_LINHA_DRE).describe('soma recebe categorias; subtotal é calculada'),
  sinal: z.enum(SINAIS_DE_LINHA_DRE).nullable().describe('null na linha subtotal'),
  ativo: z.boolean(),
  versao: VERSAO,
  acoesPermitidas: z.array(z.enum(ACOES_DA_LINHA_DRE)).describe('Vazia sem cadastros.gerenciar'),
}) satisfies z.ZodType<LinhaDreDto>;
