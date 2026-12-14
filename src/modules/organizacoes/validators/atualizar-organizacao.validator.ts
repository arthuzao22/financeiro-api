import { z } from 'zod';
import {
  CepSchema,
  EmailDeEntradaSchema,
  FusoSchema,
  TelefoneSchema,
  textoDeCadastro,
  UfSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Tetos técnicos dos textos (a razão social da Receita vai até 150 caracteres). */
const TAMANHO_MAXIMO_NOME = 150;
const TAMANHO_MAXIMO_LOGRADOURO = 150;
const TAMANHO_MAXIMO_NUMERO = 20;
const TAMANHO_MAXIMO_COMPLEMENTO = 100;
const TAMANHO_MAXIMO_BAIRRO = 100;
const TAMANHO_MAXIMO_CIDADE = 100;

/** Colunas que a própria empresa edita (`docs/02` §4.2), com o tipo guardado. */
export interface CamposEditaveisDaOrganizacao {
  razaoSocial: string;
  nomeFantasia: string;
  fuso: string;
  email: string | null;
  telefone: string | null;
  cep: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
}

export type CampoEditavel = keyof CamposEditaveisDaOrganizacao;

export const CAMPOS_EDITAVEIS: readonly CampoEditavel[] = [
  'razaoSocial',
  'nomeFantasia',
  'fuso',
  'email',
  'telefone',
  'cep',
  'logradouro',
  'numero',
  'complemento',
  'bairro',
  'cidade',
  'uf',
];

/**
 * PATCH parcial: ausente = não muda; `null` limpa os campos opcionais. `documento`, `status`,
 * grupo, origem e aprovação ficam de fora: só a plataforma muda (trigger
 * `organizacoes_proteger_colunas`), e o `.strict()` recusa com 400.
 */
export type EntradaAtualizarOrganizacao = {
  [K in CampoEditavel]?: CamposEditaveisDaOrganizacao[K] | undefined;
};

function algumCampo(entrada: Readonly<Record<string, unknown>>, contexto: z.RefinementCtx): void {
  if (Object.values(entrada).some((valor) => valor !== undefined)) return;
  contexto.addIssue({ code: 'custom', message: 'Envie ao menos um campo para alterar', path: [] });
}

export class AtualizarOrganizacaoValidator extends ValidadorEntrada<EntradaAtualizarOrganizacao> {
  protected readonly schema = z
    .object({
      razaoSocial: textoDeCadastro(TAMANHO_MAXIMO_NOME).optional(),
      nomeFantasia: textoDeCadastro(TAMANHO_MAXIMO_NOME).optional(),
      fuso: FusoSchema.optional(),
      email: EmailDeEntradaSchema.nullable().optional(),
      telefone: TelefoneSchema.nullable().optional(),
      cep: CepSchema.nullable().optional(),
      logradouro: textoDeCadastro(TAMANHO_MAXIMO_LOGRADOURO).nullable().optional(),
      numero: textoDeCadastro(TAMANHO_MAXIMO_NUMERO).nullable().optional(),
      complemento: textoDeCadastro(TAMANHO_MAXIMO_COMPLEMENTO).nullable().optional(),
      bairro: textoDeCadastro(TAMANHO_MAXIMO_BAIRRO).nullable().optional(),
      cidade: textoDeCadastro(TAMANHO_MAXIMO_CIDADE).nullable().optional(),
      uf: UfSchema.nullable().optional(),
    })
    .strict()
    .superRefine(algumCampo)
    .meta({ minProperties: 1 });
}
