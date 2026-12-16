import { z } from 'zod';
import {
  type CategoriaDoModelo,
  type LinhaDoModelo,
  SINAIS_DE_LINHA_DRE,
  TIPOS_DE_LINHA_DRE,
} from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import { FUNCOES_DE_CATEGORIA } from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import { NATUREZAS } from '../../../domain/plano-de-contas/natureza.js';
import { textoDeCadastro } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

const TAMANHO_MAXIMO_NOME = 100;
const ORDEM_MAXIMA = 999;
const MAXIMO_DE_LINHAS = 30;
/** 200, e não 300: no pior caso (códigos e nomes no tamanho máximo), 300 passam do corpo de 100 kB. */
const MAXIMO_DE_CATEGORIAS = 200;

/**
 * Código de linha ou categoria: começa com letra ou dígito; até 40 caracteres (letras, dígitos, `.`,
 * `_`, `-`). O desenho previa 20, mas o modelo inicial tem códigos de linha maiores
 * (`despesas_administrativas`, 24) e o GET precisa voltar no PUT.
 */
export const FORMATO_CODIGO_DO_MODELO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
/** SHA-256 em hex minúsculo, como o GET devolve. */
export const FORMATO_VERSAO_DO_MODELO = /^[0-9a-f]{64}$/;

/** `PUT /plataforma/modelo-plano-de-contas`: o modelo inteiro, com a `versao` lida no GET. */
export interface EntradaTrocarModelo {
  readonly versao: string;
  readonly linhas: readonly LinhaDoModelo[];
  readonly categorias: readonly CategoriaDoModelo[];
}

const CodigoSchema = z
  .string()
  .regex(
    FORMATO_CODIGO_DO_MODELO,
    'Use até 40 letras, dígitos, ".", "_" ou "-", começando por letra ou dígito',
  );

/** Sinal só na linha `soma`, e nela obrigatório (CHECK `modelo_linhas_dre_sinal_ck`). */
function sinalCoerente(linha: LinhaDoModelo, contexto: z.RefinementCtx): void {
  if ((linha.tipo === 'soma') === (linha.sinal !== null)) return;
  const message = linha.tipo === 'soma' ? 'Linha soma exige sinal' : 'Linha subtotal não tem sinal';
  contexto.addIssue({ code: 'custom', message, path: ['sinal'] });
}

const LinhaSchema = z
  .object({
    codigo: CodigoSchema,
    nome: textoDeCadastro(TAMANHO_MAXIMO_NOME),
    ordem: z.number().int().min(1).max(ORDEM_MAXIMA).describe('Posição na DRE, única entre as linhas'),
    tipo: z.enum(TIPOS_DE_LINHA_DRE).describe('soma recebe categorias; subtotal é calculada'),
    sinal: z.enum(SINAIS_DE_LINHA_DRE).nullable().describe('Obrigatório na linha soma; null na subtotal'),
  })
  .strict()
  .superRefine(sinalCoerente);

const CategoriaSchema = z
  .object({
    codigo: CodigoSchema,
    nome: textoDeCadastro(TAMANHO_MAXIMO_NOME),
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
