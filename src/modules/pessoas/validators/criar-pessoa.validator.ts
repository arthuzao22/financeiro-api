import { z } from 'zod';
import type { DadosBancarios } from '../../../domain/pessoas/dados-bancarios.js';
import type { Documento } from '../../../domain/valores/documento.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import {
  algumPapel,
  CamposDeCadastroDaPessoa,
  documentoDoTipo,
  type TipoPessoa,
} from './campos-da-pessoa.js';

/** `POST /pessoas`: os opcionais ausentes valem `null`. */
export interface EntradaCriarPessoa {
  readonly tipoPessoa: TipoPessoa;
  readonly documento: Documento | null;
  readonly nome: string;
  readonly nomeFantasia: string | null;
  readonly ehCliente: boolean;
  readonly ehFornecedor: boolean;
  readonly email: string | null;
  readonly telefone: string | null;
  readonly cep: string | null;
  readonly logradouro: string | null;
  readonly numero: string | null;
  readonly complemento: string | null;
  readonly bairro: string | null;
  readonly cidade: string | null;
  readonly uf: string | null;
  readonly observacoes: string | null;
  readonly dadosBancarios: DadosBancarios | null;
}

const C = CamposDeCadastroDaPessoa;

export class CriarPessoaValidator extends ValidadorEntrada<EntradaCriarPessoa> {
  protected readonly schema = z
    .object({
      tipoPessoa: C.tipoPessoa,
      documento: C.documento.default(null),
      nome: C.nome,
      nomeFantasia: C.nomeFantasia.default(null),
      ehCliente: C.ehCliente,
      ehFornecedor: C.ehFornecedor,
      email: C.email.default(null),
      telefone: C.telefone.default(null),
      cep: C.cep.default(null),
      logradouro: C.logradouro.default(null),
      numero: C.numero.default(null),
      complemento: C.complemento.default(null),
      bairro: C.bairro.default(null),
      cidade: C.cidade.default(null),
      uf: C.uf.default(null),
      observacoes: C.observacoes.default(null),
      dadosBancarios: C.dadosBancarios.default(null),
    })
    .strict()
    .superRefine(documentoDoTipo)
    .superRefine(algumPapel);
}
