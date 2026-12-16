import { z } from 'zod';
import {
  type CategoriaDoModelo,
  type LinhaDoModelo,
  SINAIS_DE_LINHA_DRE,
  TIPOS_DE_LINHA_DRE,
} from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import { FUNCOES_DE_CATEGORIA } from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import { NATUREZAS } from '../../../domain/plano-de-contas/natureza.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CodigoSchema, NomeDoPlanoSchema, OrdemSchema, sinalCoerente } from './campos-do-plano.js';

const MAXIMO_DE_LINHAS = 30;
/** 200, e não 300: no pior caso (códigos e nomes no tamanho máximo), 300 passam do corpo de 100 kB. */
const MAXIMO_DE_CATEGORIAS = 200;

/** SHA-256 em hex minúsculo, como o GET devolve. */
export const FORMATO_VERSAO_DO_MODELO = /^[0-9a-f]{64}$/;

/** `PUT /plataforma/modelo-plano-de-contas`: o modelo inteiro, com a `versao` lida no GET. */
export interface EntradaTrocarModelo {
  readonly versao: string;
  readonly linhas: readonly LinhaDoModelo[];
  readonly categorias: readonly CategoriaDoModelo[];
}

const LinhaSchema = z
  .object({
    codigo: CodigoSchema,
    nome: NomeDoPlanoSchema,
    ordem: OrdemSchema,
    tipo: z.enum(TIPOS_DE_LINHA_DRE).describe('soma recebe categorias; subtotal é calculada'),
    sinal: z.enum(SINAIS_DE_LINHA_DRE).nullable().describe('Obrigatório na linha soma; null na subtotal'),
  })
  .strict()
  .superRefine(sinalCoerente);

const CategoriaSchema = z
  .object({
    codigo: CodigoSchema,
    nome: NomeDoPlanoSchema,
    paiCodigo: CodigoSchema.nullable().describe(
      'Código da categoria pai (sintética, mesma natureza); null na raiz',
    ),
    natureza: z.enum(NATUREZAS),
    analitica: z.boolean().describe('Analítica recebe lançamentos; sintética só agrupa'),
    linhaDreCodigo: CodigoSchema.nullable().describe(
      'Linha soma da DRE: obrigatória na analítica não patrimonial; null na sintética e na patrimonial',
    ),
    funcao: z
      .enum(FUNCOES_DE_CATEGORIA)
      .nullable()
      .describe('Papel fixo nos lançamentos automáticos; só em analítica, uma categoria por função'),
  })
  .strict();

/**
 * Formato do modelo (400 `validacao`). As regras entre itens (códigos, árvore, linha da DRE,
 * funções) ficam no domínio (`ModeloDoPlanoDeContas.validar`, 422 `modelo_invalido`).
 */
export class TrocarModeloValidator extends ValidadorEntrada<EntradaTrocarModelo> {
  protected readonly schema = z
    .object({
      versao: z
        .string()
        .regex(FORMATO_VERSAO_DO_MODELO, 'Use a versao devolvida pelo GET (64 caracteres hex)')
        .describe('Versão lida no GET (trava otimista)'),
      linhas: z.array(LinhaSchema).min(1).max(MAXIMO_DE_LINHAS),
      categorias: z.array(CategoriaSchema).min(1).max(MAXIMO_DE_CATEGORIAS),
    })
    .strict();
}
