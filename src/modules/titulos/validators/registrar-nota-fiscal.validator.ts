import { z } from 'zod';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import {
  SEM_CONTROLE,
  SEM_CONTROLE_NO_CONTRATO,
  textoDeCadastro,
  UuidSchema,
  VersaoSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { DataDeNegocioSchema } from './campos-do-titulo.js';

const TAMANHO_NUMERO = 30;
const TAMANHO_CODIGO = 60;
const TAMANHO_LINK = 500;

/** `PUT /titulos/:id/nota-fiscal` (S4.8, D58 h, k): a nota inteira; opcional ausente = nulo. */
export interface EntradaRegistrarNotaFiscal {
  /** Ausente = "ainda não há nota"; presente = a versão lida da nota. */
  readonly versao?: number | undefined;
  readonly numero: string;
  readonly emitidaEm: DataDeNegocio;
  readonly codigoVerificacao?: string | undefined;
  readonly link?: string | undefined;
  readonly pdfArquivoId?: string | undefined;
  readonly xmlArquivoId?: string | undefined;
}

/** Esquema em minúsculas, como o CHECK `notas_fiscais_link_ck` (`^https?://`). */
const COMECO_DO_LINK = /^https?:\/\//;

/**
 * D58 (k): aparado, até 500, sem caractere de controle ou invisível (o mesmo recorte de
 * `textoDeCadastro`), começando por `http://` ou `https://` em minúsculas e URL válida. O que não
 * passa é 400 `validacao`: nada é normalizado em silêncio.
 */
const LinkSchema = z
  .string()
  .trim()
  .max(TAMANHO_LINK)
  .refine((valor) => SEM_CONTROLE.test(valor), 'Caractere de controle ou invisível não é aceito')
  .refine((valor) => COMECO_DO_LINK.test(valor), 'O link começa por http:// ou https:// (em minúsculas)')
  .pipe(z.url({ protocol: /^https?$/ }))
  .meta({ format: 'uri', pattern: `^https?://${SEM_CONTROLE_NO_CONTRATO.slice(1)}` });

/**
 * A nota emitida fora do ZFlow (portal da prefeitura, sistema do contador), como no ZGo: número e
 * data obrigatórios; código, link e arquivos ajudam a conferir. Os arquivos precisam estar enviados
 * e confirmados na categoria `nota_fiscal` (conferido no service).
 */
export class RegistrarNotaFiscalValidator extends ValidadorEntrada<EntradaRegistrarNotaFiscal> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.optional().describe(
        'A versão lida da nota; ausente só quando o título ainda não tem nota (senão 409 estado_alterado)',
      ),
      numero: textoDeCadastro(TAMANHO_NUMERO),
      emitidaEm: DataDeNegocioSchema.describe('"AAAA-MM-DD", até hoje no fuso da empresa'),
      codigoVerificacao: textoDeCadastro(TAMANHO_CODIGO).optional(),
      link: LinkSchema.optional().describe('http ou https'),
      pdfArquivoId: UuidSchema.optional().describe('Arquivo confirmado da categoria nota_fiscal, em PDF'),
      xmlArquivoId: UuidSchema.optional().describe(
        'Arquivo confirmado da categoria nota_fiscal, em application/xml',
      ),
    })
    .strict();
}
