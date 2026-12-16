import { z } from 'zod';
import {
  ChavePix,
  TIPOS_DE_CHAVE_PIX,
  TAMANHO_MAXIMO_CHAVE_PIX,
  type TipoDeChavePix,
} from '../../../domain/pessoas/chave-pix.js';
import { TIPOS_DE_CONTA, type DadosBancarios } from '../../../domain/pessoas/dados-bancarios.js';
import { Documento } from '../../../domain/valores/documento.js';
import {
  CepSchema,
  DocumentoSchema,
  EmailDeEntradaSchema,
  TelefoneSchema,
  textoDeCadastro,
  UfSchema,
} from '../../../shared/validators/schemas-comuns.js';

/** Pessoa física (CPF) ou jurídica (CNPJ), CHECK `pessoas_tipo_pessoa_ck`. */
export const TIPOS_DE_PESSOA = ['pf', 'pj'] as const;
export type TipoPessoa = (typeof TIPOS_DE_PESSOA)[number];

/** Tetos técnicos (os do endereço são os da empresa, `atualizar-organizacao.validator.ts`). */
const TAMANHO_MAXIMO_NOME = 150;
const TAMANHO_MAXIMO_LOGRADOURO = 150;
const TAMANHO_MAXIMO_NUMERO = 20;
const TAMANHO_MAXIMO_COMPLEMENTO = 100;
const TAMANHO_MAXIMO_BAIRRO = 100;
const TAMANHO_MAXIMO_CIDADE = 100;
const TAMANHO_MAXIMO_OBSERVACOES = 2000;

/** Sem caractere de controle nem invisível (a quebra de linha sai antes de conferir). */
const SEM_CONTROLE = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u;
const QUEBRA_DE_LINHA = /\r?\n/g;
/** `\r\n` (texto colado do Windows) vira `\n`. */
const QUEBRA_DO_WINDOWS = /\r\n/g;
/** O mesmo recorte para o contrato (como o `textoDeCadastro`, deixando passar U+000A e U+000D). */
const SEM_CONTROLE_EXCETO_LINHA_NO_CONTRATO =
  '^[^\\u0000-\\u0009\\u000B-\\u000C\\u000E-\\u001F\\u007F-\\u009F\\u00AD\\u0600-\\u0605\\u061C\\u06DD\\u070F\\u0890-\\u0891' +
  '\\u08E2\\u180E\\u200B-\\u200F\\u2028-\\u202E\\u2060-\\u2064\\u2066-\\u206F\\uFEFF\\uFFF9-\\uFFFB]*$';

/** Observações: texto livre de várias linhas, aparado, com teto. */
const ObservacoesSchema = z
  .string()
  .trim()
  .min(1)
  .max(TAMANHO_MAXIMO_OBSERVACOES)
  .refine(
    (valor) => SEM_CONTROLE.test(valor.replace(QUEBRA_DE_LINHA, '')),
    'Caractere de controle ou invisível não é aceito (só a quebra de linha)',
  )
  .transform((valor) => valor.replace(QUEBRA_DO_WINDOWS, '\n'))
  .meta({ pattern: SEM_CONTROLE_EXCETO_LINHA_NO_CONTRATO });

/** Agência e conta com dígito: `x` vira `X`. */
const comDigitoMaiusculo = (valor: string): string => valor.toUpperCase();

/** Dados bancários e Pix como chegam (antes das regras entre campos). */
const CamposBancarios = z
  .object({
    banco: z
      .string()
      .regex(/^\d{3}$/, 'Código COMPE de 3 dígitos')
      .nullable()
      .default(null),
    agencia: z
      .string()
      .regex(/^\d{1,5}(-[0-9Xx])?$/, 'Até 5 dígitos e o dígito opcional, ex.: "1234-5"')
      .transform(comDigitoMaiusculo)
      .nullable()
      .default(null),
    conta: z
      .string()
      .regex(/^\d{1,20}(-[0-9Xx]{1,2})?$/, 'Até 20 dígitos e o dígito opcional, ex.: "12345-6"')
      .transform(comDigitoMaiusculo)
      .nullable()
      .default(null),
    tipoConta: z.enum(TIPOS_DE_CONTA).nullable().default(null),
    tipoChavePix: z.enum(TIPOS_DE_CHAVE_PIX).nullable().default(null),
    chavePix: z.string().trim().min(1).max(TAMANHO_MAXIMO_CHAVE_PIX).nullable().default(null),
  })
  .strict();

type CamposBancariosLidos = z.output<typeof CamposBancarios>;

function ehTipoDeChavePix(valor: unknown): valor is TipoDeChavePix {
  return TIPOS_DE_CHAVE_PIX.some((tipo) => tipo === valor);
}

function todosOuNenhum(valores: readonly unknown[]): boolean {
  const preenchidos = valores.filter((valor) => valor !== null).length;
  return preenchidos === 0 || preenchidos === valores.length;
}

/** Banco, agência, conta e tipo juntos; tipo e chave Pix juntos; ao menos um dos dois grupos. */
function conferirGrupos(dados: CamposBancariosLidos, contexto: z.RefinementCtx): void {
  const { banco, agencia, conta, tipoConta, tipoChavePix, chavePix } = dados;
  if (!todosOuNenhum([banco, agencia, conta, tipoConta])) {
    const mensagem = 'Envie banco, agencia, conta e tipoConta juntos';
    contexto.addIssue({ code: 'custom', message: mensagem, path: ['conta'] });
  }
  if (!todosOuNenhum([tipoChavePix, chavePix])) {
    contexto.addIssue({
      code: 'custom',
      message: 'Envie tipoChavePix e chavePix juntos',
      path: ['chavePix'],
    });
  }
  if (Object.values(dados).every((valor) => valor === null)) {
    const mensagem = 'Envie a conta, a chave Pix ou as duas (para nenhuma: dadosBancarios null)';
    contexto.addIssue({ code: 'custom', message: mensagem, path: [] });
  }
}

/** A chave Pix tem de valer para o tipo (CPF, CNPJ, e-mail, telefone +55 ou aleatória). */
function conferirChavePix(dados: CamposBancariosLidos, contexto: z.RefinementCtx): void {
  const { tipoChavePix, chavePix } = dados;
  // Com o tipo ou a chave fora do formato, o erro deles já está dado (o Zod segue até aqui).
  if (!ehTipoDeChavePix(tipoChavePix) || typeof chavePix !== 'string') return;
  if (ChavePix.ehValida(tipoChavePix, chavePix)) return;
  contexto.addIssue({
    code: 'custom',
    message: `Chave Pix inválida para o tipo ${tipoChavePix}`,
    path: ['chavePix'],
  });
}

/** A chave sai normalizada pela `ChavePix` (os refinamentos já garantiram que vale). */
function normalizar(dados: CamposBancariosLidos): DadosBancarios {
  const { tipoChavePix, chavePix } = dados;
  if (tipoChavePix === null || chavePix === null) return dados;
  return { ...dados, chavePix: ChavePix.criar(tipoChavePix, chavePix).valor };
}

/** Conta e Pix (uma de cada); o objeto enviado substitui o gravado inteiro. */
export const DadosBancariosSchema = CamposBancarios.superRefine(conferirGrupos)
  .superRefine(conferirChavePix)
  .transform(normalizar);

/** Campos de cadastro da pessoa com o formato de cada um (os opcionais aceitam `null`). */
export const CamposDeCadastroDaPessoa = {
  tipoPessoa: z.enum(TIPOS_DE_PESSOA),
  documento: DocumentoSchema.nullable(),
  nome: textoDeCadastro(TAMANHO_MAXIMO_NOME),
  nomeFantasia: textoDeCadastro(TAMANHO_MAXIMO_NOME).nullable(),
  ehCliente: z.boolean(),
  ehFornecedor: z.boolean(),
  email: EmailDeEntradaSchema.nullable(),
  telefone: TelefoneSchema.nullable(),
  cep: CepSchema.nullable(),
  logradouro: textoDeCadastro(TAMANHO_MAXIMO_LOGRADOURO).nullable(),
  numero: textoDeCadastro(TAMANHO_MAXIMO_NUMERO).nullable(),
  complemento: textoDeCadastro(TAMANHO_MAXIMO_COMPLEMENTO).nullable(),
  bairro: textoDeCadastro(TAMANHO_MAXIMO_BAIRRO).nullable(),
  cidade: textoDeCadastro(TAMANHO_MAXIMO_CIDADE).nullable(),
  uf: UfSchema.nullable(),
  observacoes: ObservacoesSchema.nullable(),
  dadosBancarios: DadosBancariosSchema.nullable(),
};

/** O que a entrada pode trazer de cada campo (POST com todos; PATCH com parte). */
export interface CamposDaEntrada {
  readonly tipoPessoa?: TipoPessoa | undefined;
  readonly documento?: Documento | null | undefined;
  readonly ehCliente?: boolean | undefined;
  readonly ehFornecedor?: boolean | undefined;
}

/**
 * PF só com CPF; PJ só com CNPJ (quando os dois vieram). O Zod roda o refinamento do objeto mesmo
 * com o documento inválido (ainda texto): aí o erro do documento já está dado.
 */
export function documentoDoTipo(entrada: CamposDaEntrada, contexto: z.RefinementCtx): void {
  const { tipoPessoa, documento } = entrada;
  if (tipoPessoa === undefined || !(documento instanceof Documento)) return;
  const esperado = tipoPessoa === 'pf' ? 'cpf' : 'cnpj';
  if (documento.tipo === esperado) return;
  const mensagem = tipoPessoa === 'pf' ? 'Pessoa física usa CPF' : 'Pessoa jurídica usa CNPJ';
  contexto.addIssue({ code: 'custom', message: mensagem, path: ['documento'] });
}

/** Cliente, fornecedor ou os dois (quando os dois vieram). */
export function algumPapel(entrada: CamposDaEntrada, contexto: z.RefinementCtx): void {
  const { ehCliente, ehFornecedor } = entrada;
  if (ehCliente === undefined || ehFornecedor === undefined || ehCliente || ehFornecedor) return;
  const mensagem = 'A pessoa é cliente, fornecedor ou os dois';
  contexto.addIssue({ code: 'custom', message: mensagem, path: ['ehCliente'] });
}
