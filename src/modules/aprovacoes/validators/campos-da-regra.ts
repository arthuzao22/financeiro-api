import { z } from 'zod';
import { PAPEIS, type Papel } from '../../../domain/permissoes/catalogo.js';
import { NomeDeCadastroSchema } from '../../../shared/validators/campos-de-cadastro.js';
import { DinheiroSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';

/** Cabe com folga no int4 da coluna. */
export const PRIORIDADE_MAXIMA = 1_000_000;
export const MAXIMO_DE_NIVEIS = 10;
export const MAXIMO_DE_PESSOAS_POR_NIVEL = 50;
export const MAXIMO_DE_APROVACOES_POR_NIVEL = 50;
export const MAXIMO_DE_CATEGORIAS = 100;
export const MAXIMO_DE_CENTROS = 100;

/** Um nível como vem no corpo; a ordem é a posição na lista. */
export interface EntradaDoNivel {
  readonly aprovacoesMinimas: number;
  readonly usuarioIds: readonly string[];
  readonly papel: Papel | null;
}

function semRepeticao(lista: readonly string[]): boolean {
  return new Set(lista).size === lista.length;
}

/** Ids em minúsculas (a repetição e o domínio comparam texto), sem repetição, com teto. */
function listaDeIds(maximo: number): z.ZodType<string[], string[]> {
  return z
    .array(UuidSchema)
    .max(maximo)
    .refine(semRepeticao, 'Id repetido na lista')
    .meta({ uniqueItems: true });
}

/** Só o formato: mínimo menor que 1, pessoas e papel juntos etc. são 422 do domínio (`montarRegra`). */
const NivelSchema = z
  .object({
    aprovacoesMinimas: z
      .number()
      .int()
      .max(MAXIMO_DE_APROVACOES_POR_NIVEL)
      .meta({ minimum: 1 })
      .describe('Ao menos 1 e, com pessoas nomeadas, até a quantidade delas (422)'),
    usuarioIds: listaDeIds(MAXIMO_DE_PESSOAS_POR_NIVEL)
      .default([])
      .describe('Pessoas nomeadas, com vínculo na empresa; nunca junto com papel (422)'),
    papel: z
      .enum(PAPEIS)
      .nullable()
      .default(null)
      .describe('Qualquer pessoa com o papel; nunca junto com usuarioIds (422)'),
  })
  .strict();

/** Os campos da regra (D61). Na criação ganham padrão; no PATCH, ausente mantém. */
export const CamposDaRegra = {
  nome: NomeDeCadastroSchema.describe('Pode repetir'),
  prioridade: z
    .number()
    .int()
    .min(0)
    .max(PRIORIDADE_MAXIMA)
    .describe('Número maior vale mais; só desempata regras igualmente restritivas (D61 b)'),
  ativo: z.boolean().describe('Só regra ativa se aplica a título'),
  valorMinimo: DinheiroSchema.nullable().describe(
    'Limite inclusivo sobre o total do título; null = sem mínimo',
  ),
  valorMaximo: DinheiroSchema.refine((valor) => !valor.ehZero(), 'O máximo precisa ser maior que zero')
    .nullable()
    .describe('Maior que zero; limite inclusivo; null = sem máximo'),
  categoriaIds: listaDeIds(MAXIMO_DE_CATEGORIAS).describe(
    'Vazia = qualquer; a categoria pai cobre as filhas',
  ),
  centroDeCustoIds: listaDeIds(MAXIMO_DE_CENTROS).describe('Vazia = qualquer; o centro pai cobre os filhos'),
  niveis: z
    .array(NivelSchema)
    .max(MAXIMO_DE_NIVEIS)
    .describe('A posição na lista é a ordem; ao menos um (422)'),
};
