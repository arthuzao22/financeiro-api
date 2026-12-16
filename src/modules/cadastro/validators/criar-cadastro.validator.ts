import { z } from 'zod';
import {
  DocumentoSchema,
  EmailDeEntradaSchema,
  textoDeCadastro,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CamposDeCadastroDaOrganizacao } from '../../organizacoes/validators/atualizar-organizacao.validator.js';

/** Mesmo teto do nome do admin criado pela plataforma (S2.4b). */
const TAMANHO_MAXIMO_NOME_DO_ADMIN = 150;
/** O honeypot só precisa caber no corpo; qualquer conteúdo não vazio descarta o pedido. */
const TAMANHO_MAXIMO_HONEYPOT = 200;

const C = CamposDeCadastroDaOrganizacao;

const CriarCadastroSchema = z
  .object({
    empresa: z
      .object({
        razaoSocial: C.razaoSocial,
        nomeFantasia: C.nomeFantasia.optional().describe('Ausente: usa a razão social'),
        documento: DocumentoSchema.describe('CPF ou CNPJ (inclusive alfanumérico), com dígito verificador'),
        telefone: C.telefone.optional(),
        uf: C.uf.optional(),
      })
      .strict(),
    admin: z
      .object({
        nome: textoDeCadastro(TAMANHO_MAXIMO_NOME_DO_ADMIN),
        email: EmailDeEntradaSchema.describe('Recebe o link de confirmação (e vira o login)'),
      })
      .strict(),
    aceiteDosTermos: z.literal(true).describe('Aceite dos termos de uso (obrigatório)'),
    site: z
      .string()
      .max(TAMANHO_MAXIMO_HONEYPOT)
      .optional()
      .describe('Não preencher (campo invisível do formulário). Preenchido: o pedido é descartado com 202'),
  })
  .strict();

/** `POST /cadastro` (S2.5, D38): a empresa, o primeiro admin, o aceite dos termos e o honeypot. Sem senha. */
export type EntradaCriarCadastro = z.output<typeof CriarCadastroSchema>;

export class CriarCadastroValidator extends ValidadorEntrada<EntradaCriarCadastro> {
  protected readonly schema = CriarCadastroSchema;
}
