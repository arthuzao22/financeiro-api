import { z } from 'zod';
import type { DadosBancarios } from '../../../domain/pessoas/dados-bancarios.js';
import type { Documento } from '../../../domain/valores/documento.js';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import {
  algumPapel,
  CamposDeCadastroDaPessoa,
  documentoDoTipo,
  type CamposDaEntrada,
  type TipoPessoa,
} from './campos-da-pessoa.js';

/**
 * `PATCH /pessoas/:id`: ausente = não muda; `null` limpa o opcional; `dadosBancarios` enviado
 * substitui o gravado inteiro. `tipoPessoa` e `documento` andam juntos, `ehCliente` e
 * `ehFornecedor` também. `versao` obrigatória (trava otimista). `ativo` muda só pelas ações.
 */
export interface EntradaAlterarPessoa {
  readonly versao: number;
  readonly tipoPessoa?: TipoPessoa | undefined;
  readonly documento?: Documento | null | undefined;
  readonly nome?: string | undefined;
  readonly nomeFantasia?: string | null | undefined;
  readonly ehCliente?: boolean | undefined;
  readonly ehFornecedor?: boolean | undefined;
  readonly email?: string | null | undefined;
  readonly telefone?: string | null | undefined;
  readonly cep?: string | null | undefined;
  readonly logradouro?: string | null | undefined;
  readonly numero?: string | null | undefined;
  readonly complemento?: string | null | undefined;
  readonly bairro?: string | null | undefined;
  readonly cidade?: string | null | undefined;
  readonly uf?: string | null | undefined;
  readonly observacoes?: string | null | undefined;
  readonly dadosBancarios?: DadosBancarios | null | undefined;
}

/** Pares que só mudam juntos (um sem o outro deixaria a pessoa incoerente sem o cliente ver). */
const PARES: readonly (readonly [keyof CamposDaEntrada, keyof CamposDaEntrada])[] = [
  ['tipoPessoa', 'documento'],
  ['ehCliente', 'ehFornecedor'],
];

function paresJuntos(entrada: CamposDaEntrada, contexto: z.RefinementCtx): void {
  for (const [um, outro] of PARES) {
    if ((entrada[um] === undefined) === (entrada[outro] === undefined)) continue;
    const faltando = entrada[um] === undefined ? um : outro;
    contexto.addIssue({ code: 'custom', message: `Envie ${um} e ${outro} juntos`, path: [faltando] });
  }
}

function algumCampo(entrada: Readonly<Record<string, unknown>>, contexto: z.RefinementCtx): void {
  const campos = Object.entries(entrada).filter(
    ([chave, valor]) => chave !== 'versao' && valor !== undefined,
  );
  if (campos.length > 0) return;
  contexto.addIssue({ code: 'custom', message: 'Envie ao menos um campo para alterar', path: [] });
}

const C = CamposDeCadastroDaPessoa;

export class AlterarPessoaValidator extends ValidadorEntrada<EntradaAlterarPessoa> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema,
      tipoPessoa: C.tipoPessoa.optional(),
      documento: C.documento.optional(),
      nome: C.nome.optional(),
      nomeFantasia: C.nomeFantasia.optional(),
      ehCliente: C.ehCliente.optional(),
      ehFornecedor: C.ehFornecedor.optional(),
      email: C.email.optional(),
      telefone: C.telefone.optional(),
      cep: C.cep.optional(),
      logradouro: C.logradouro.optional(),
      numero: C.numero.optional(),
      complemento: C.complemento.optional(),
      bairro: C.bairro.optional(),
      cidade: C.cidade.optional(),
      uf: C.uf.optional(),
      observacoes: C.observacoes.optional(),
      dadosBancarios: C.dadosBancarios.optional(),
    })
    .strict()
    .superRefine(algumCampo)
    .superRefine(paresJuntos)
    .superRefine(documentoDoTipo)
    .superRefine(algumPapel)
    .meta({ minProperties: 2 });
}
