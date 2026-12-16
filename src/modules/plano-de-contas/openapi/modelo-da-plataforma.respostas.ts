import { z } from 'zod';
import {
  SINAIS_DE_LINHA_DRE,
  TIPOS_DE_LINHA_DRE,
} from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import { FUNCOES_DE_CATEGORIA } from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import { NATUREZAS } from '../../../domain/plano-de-contas/natureza.js';
import type { ModeloDto } from '../mappers/modelo.mapper.js';

// Resposta de /plataforma/modelo-plano-de-contas para o contrato. O `satisfies` quebra a compilação
// se o mapper passar a devolver um campo obrigatório que o contrato não descreve.

export const LinhaDoModeloSchema = z.object({
  codigo: z.string(),
  nome: z.string(),
  ordem: z.number().int(),
  tipo: z.enum(TIPOS_DE_LINHA_DRE),
  sinal: z.enum(SINAIS_DE_LINHA_DRE).nullable().describe('null na linha subtotal'),
});

export const CategoriaDoModeloSchema = z.object({
  codigo: z.string(),
  nome: z.string(),
  paiCodigo: z.string().nullable(),
  natureza: z.enum(NATUREZAS),
  analitica: z.boolean(),
  linhaDreCodigo: z.string().nullable(),
  funcao: z.enum(FUNCOES_DE_CATEGORIA).nullable(),
});

export const ModeloSchema = z.object({
  versao: z.string().describe('SHA-256 (hex) do conteúdo; enviada de volta no PUT (trava otimista)'),
  linhas: z.array(LinhaDoModeloSchema).describe('Linhas da DRE por ordem'),
  categorias: z.array(CategoriaDoModeloSchema).describe('Categorias por código'),
}) satisfies z.ZodType<ModeloDto>;
