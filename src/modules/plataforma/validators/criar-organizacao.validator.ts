import { z } from 'zod';
import { FUSO_PADRAO } from '../../../domain/valores/data-de-negocio.js';
import type { Documento } from '../../../domain/valores/documento.js';
import {
  DocumentoSchema,
  EmailDeEntradaSchema,
  textoDeCadastro,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import {
  CamposDeCadastroDaOrganizacao,
  type CamposEditaveisDaOrganizacao,
} from '../../organizacoes/validators/atualizar-organizacao.validator.js';

/** Mesmo teto dos nomes de cadastro (S1.6) e do convite (S1.7). */
const TAMANHO_MAXIMO_NOME_DO_ADMIN = 150;

/**
 * `POST /plataforma/organizacoes` (S2.4b): os dados de cadastro da empresa (os mesmos do
 * `PATCH /organizacao`, mais o documento) e o primeiro admin, que recebe um convite. Opcionais
 * ausentes = null; fuso ausente = `America/Sao_Paulo`.
 */
export interface EntradaCriarOrganizacao extends Readonly<CamposEditaveisDaOrganizacao> {
  readonly documento: Documento;
  readonly adminEmail: string;
  /** Nome da conta nova do admin; ignorado se o e-mail já tem conta. */
  readonly adminNome: string;
}

const C = CamposDeCadastroDaOrganizacao;

export class CriarOrganizacaoValidator extends ValidadorEntrada<EntradaCriarOrganizacao> {
  protected readonly schema = z
    .object({
      razaoSocial: C.razaoSocial,
      nomeFantasia: C.nomeFantasia,
      documento: DocumentoSchema.describe('CPF ou CNPJ (inclusive alfanumérico); único na plataforma'),
      fuso: C.fuso.default(FUSO_PADRAO),
      email: C.email.default(null),
      telefone: C.telefone.default(null),
      cep: C.cep.default(null),
      logradouro: C.logradouro.default(null),
      numero: C.numero.default(null),
      complemento: C.complemento.default(null),
      bairro: C.bairro.default(null),
      cidade: C.cidade.default(null),
      uf: C.uf.default(null),
      adminEmail: EmailDeEntradaSchema.describe('E-mail do primeiro admin da empresa (recebe o convite)'),
      adminNome: textoDeCadastro(TAMANHO_MAXIMO_NOME_DO_ADMIN).describe(
        'Nome da conta do primeiro admin; ignorado se o e-mail já tem conta',
      ),
    })
    .strict();
}
