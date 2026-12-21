import type { TipoDeAnexo } from '../../../domain/titulos/anexos-do-titulo.js';
import type { NotaFiscal } from '../../../domain/titulos/nota-fiscal.js';
import type { Retrato } from './retratos-do-titulo.js';

/** O anexo na auditoria (D58 m): `depois` de `titulo.anexar` e `antes` de `titulo.desvincular_anexo`. */
export interface AnexoAuditado {
  readonly anexoId: string;
  readonly arquivoId: string;
  readonly tipo: TipoDeAnexo;
}

export function retratoDoAnexo(anexo: AnexoAuditado): Retrato {
  return { anexoId: anexo.anexoId, arquivoId: anexo.arquivoId, tipo: anexo.tipo };
}

/** A nota fiscal na auditoria (D58 m), com a versão da nota: antes a anterior, depois a nova. */
export function retratoDaNota(nota: NotaFiscal, versao: number): Retrato {
  return {
    numero: nota.numero,
    emitidaEm: nota.emitidaEm.paraTexto(),
    codigoVerificacao: nota.codigoVerificacao,
    link: nota.link,
    pdfArquivoId: nota.pdfArquivoId,
    xmlArquivoId: nota.xmlArquivoId,
    versao,
  };
}
