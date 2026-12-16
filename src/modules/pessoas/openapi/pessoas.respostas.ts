import { z } from 'zod';
import { TIPOS_DE_CHAVE_PIX } from '../../../domain/pessoas/chave-pix.js';
import { TIPOS_DE_CONTA } from '../../../domain/pessoas/dados-bancarios.js';
import { ACOES_DA_PESSOA, type PessoaDetalhadaDto, type PessoaDto } from '../mappers/pessoa.mapper.js';
import { TIPOS_DE_PESSOA } from '../validators/campos-da-pessoa.js';

// Respostas de /pessoas para o contrato. O `satisfies` quebra a compilação se o mapper passar a
// devolver um campo obrigatório que o contrato não descreve.

export const PessoaSchema = z.object({
  id: z.uuid(),
  tipoPessoa: z.enum(TIPOS_DE_PESSOA).describe('pf (CPF) ou pj (CNPJ)'),
  documento: z
    .string()
    .nullable()
    .describe('CPF ou CNPJ normalizado (sem máscara, letras maiúsculas no CNPJ alfanumérico)'),
  nome: z.string(),
  nomeFantasia: z.string().nullable(),
  ehCliente: z.boolean(),
  ehFornecedor: z.boolean(),
  email: z.string().nullable(),
  telefone: z.string().nullable(),
  cep: z.string().nullable().describe('Só os 8 dígitos'),
  logradouro: z.string().nullable(),
  numero: z.string().nullable(),
  complemento: z.string().nullable(),
  bairro: z.string().nullable(),
  cidade: z.string().nullable(),
  uf: z.string().nullable(),
  observacoes: z.string().nullable(),
  ativo: z.boolean(),
  temDadosBancarios: z
    .boolean()
    .describe('Há conta ou chave Pix gravada; os dados só em GET /pessoas/{id}, com cadastros.gerenciar'),
  versao: z.number().int().describe('Enviada de volta em PATCH, desativar e ativar (trava otimista)'),
  criadoEm: z.iso.datetime(),
  acoesPermitidas: z.array(z.enum(ACOES_DA_PESSOA)).describe('Vazia sem cadastros.gerenciar'),
}) satisfies z.ZodType<PessoaDto>;

export const DadosBancariosRespostaSchema = z.object({
  banco: z.string().nullable().describe('Código COMPE (3 dígitos)'),
  agencia: z.string().nullable(),
  conta: z.string().nullable(),
  tipoConta: z.enum(TIPOS_DE_CONTA).nullable(),
  tipoChavePix: z.enum(TIPOS_DE_CHAVE_PIX).nullable(),
  chavePix: z
    .string()
    .nullable()
    .describe('Normalizada (telefone +55DDDNUMERO, e-mail e aleatória em minúsculas)'),
});

export const PessoaDetalhadaSchema = PessoaSchema.extend({
  dadosBancarios: DadosBancariosRespostaSchema.nullable().describe(
    'Conta e chave Pix decifradas; null quando não há ou sem cadastros.gerenciar',
  ),
}) satisfies z.ZodType<PessoaDetalhadaDto>;
