import { ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';

/** D58 (d): o PDF só `application/pdf`; o XML só `application/xml` (`text/xml` é recusado no envio). */
export const FORMATOS_DA_NOTA = Object.freeze({ pdf: 'application/pdf', xml: 'application/xml' } as const);
export type FormatoDaNota = keyof typeof FORMATOS_DA_NOTA;

/** Os campos da nota que apontam para um arquivo, com o formato de cada um. */
const CAMPOS_DE_ARQUIVO = Object.freeze({ pdfArquivoId: 'pdf', xmlArquivoId: 'xml' } as const);
export type CampoDeArquivoDaNota = keyof typeof CAMPOS_DE_ARQUIVO;

/** A nota fiscal do título (D58 c), como gravada ou pedida (opcional ausente = nulo). */
export interface NotaFiscal {
  readonly numero: string;
  readonly emitidaEm: DataDeNegocio;
  readonly codigoVerificacao: string | null;
  readonly link: string | null;
  readonly pdfArquivoId: string | null;
  readonly xmlArquivoId: string | null;
}

/** Um arquivo que entrou ou mudou na nota: só este é conferido (categoria, confirmação, formato). */
export interface ArquivoNovoDaNota {
  readonly campo: CampoDeArquivoDaNota;
  readonly arquivoId: string;
  readonly mime: (typeof FORMATOS_DA_NOTA)[FormatoDaNota];
}

/** A nota a gravar e os arquivos que mudaram para um id. */
export interface PlanoDaNota {
  readonly nota: NotaFiscal;
  readonly arquivosNovos: readonly ArquivoNovoDaNota[];
}

const CAMPOS: readonly CampoDeArquivoDaNota[] = ['pdfArquivoId', 'xmlArquivoId'];

function mesmaNota(a: NotaFiscal, b: NotaFiscal): boolean {
  return (
    a.numero === b.numero &&
    a.emitidaEm.igual(b.emitidaEm) &&
    a.codigoVerificacao === b.codigoVerificacao &&
    a.link === b.link &&
    a.pdfArquivoId === b.pdfArquivoId &&
    a.xmlArquivoId === b.xmlArquivoId
  );
}

function arquivosNovos(atual: NotaFiscal | null, pedido: NotaFiscal): ArquivoNovoDaNota[] {
  return CAMPOS.flatMap((campo) => {
    const arquivoId = pedido[campo];
    if (arquivoId === null || arquivoId === atual?.[campo]) return [];
    return [{ campo, arquivoId, mime: FORMATOS_DA_NOTA[CAMPOS_DE_ARQUIVO[campo]] }];
  });
}

/**
 * Registrar ou corrigir a nota fiscal do título (D58 c, h, l). Emissão depois de hoje (fuso da
 * empresa) → 422 `nota_fiscal_data_invalida` com `detalhes.hoje`. Nota igual à gravada → `null`
 * (nada a gravar, auditar ou versionar). Senão, a nota inteira e os arquivos que mudaram para um id
 * (o service confere só estes no banco).
 */
export function planejarNota(
  atual: NotaFiscal | null,
  pedido: NotaFiscal,
  hoje: DataDeNegocio,
): PlanoDaNota | null {
  if (pedido.emitidaEm.maiorQue(hoje)) {
    throw new ErroRegra('nota_fiscal_data_invalida', { hoje: hoje.paraTexto() });
  }
  if (atual !== null && mesmaNota(atual, pedido)) return null;
  return { nota: pedido, arquivosNovos: arquivosNovos(atual, pedido) };
}
