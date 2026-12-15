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

/**
 * Campos de cadastro da empresa com o formato de cada um (os opcionais aceitam `null`). Reusados
 * pela plataforma ao criar a empresa (S2.4b).
 */
export const CamposDeCadastroDaOrganizacao = {
  razaoSocial: textoDeCadastro(TAMANHO_MAXIMO_NOME),
  nomeFantasia: textoDeCadastro(TAMANHO_MAXIMO_NOME),
  fuso: FusoSchema,
  email: EmailDeEntradaSchema.nullable(),
  telefone: TelefoneSchema.nullable(),
  cep: CepSchema.nullable(),
  logradouro: textoDeCadastro(TAMANHO_MAXIMO_LOGRADOURO).nullable(),
  numero: textoDeCadastro(TAMANHO_MAXIMO_NUMERO).nullable(),
  complemento: textoDeCadastro(TAMANHO_MAXIMO_COMPLEMENTO).nullable(),
  bairro: textoDeCadastro(TAMANHO_MAXIMO_BAIRRO).nullable(),
  cidade: textoDeCadastro(TAMANHO_MAXIMO_CIDADE).nullable(),
  uf: UfSchema.nullable(),
};

const C = CamposDeCadastroDaOrganizacao;

export class AtualizarOrganizacaoValidator extends ValidadorEntrada<EntradaAtualizarOrganizacao> {
  protected readonly schema = z
    .object({
      razaoSocial: C.razaoSocial.optional(),
      nomeFantasia: C.nomeFantasia.optional(),
      fuso: C.fuso.optional(),
      email: C.email.optional(),
      telefone: C.telefone.optional(),
      cep: C.cep.optional(),
      logradouro: C.logradouro.optional(),
      numero: C.numero.optional(),
      complemento: C.complemento.optional(),
      bairro: C.bairro.optional(),
      cidade: C.cidade.optional(),
      uf: C.uf.optional(),
    })
    .strict()
    .superRefine(algumCampo)
    .meta({ minProperties: 1 });
}
