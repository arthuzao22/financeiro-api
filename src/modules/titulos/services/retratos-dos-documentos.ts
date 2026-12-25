import type { TipoDeAnexo } from '../../../domain/titulos/anexos-do-titulo.js';
import type { NotaFiscal } from '../../../domain/titulos/nota-fiscal.js';
import type { Retrato } from './retratos-do-titulo.js';

/** O anexo na auditoria (D58 m): `depois` de `titulo.anexar` e `antes` de `titulo.desvincular_anexo`. */
export interface AnexoAuditado {
  readonly anexoId: string;
  readonly arquivoId: string;
  readonly tipo: TipoDeAnexo;
  readonly movimentacaoId: string | null;
}

/** `movimentacaoId` só no comprovante de baixa: o retrato do anexo comum segue como antes. */
export function retratoDoAnexo({ anexoId, arquivoId, tipo, movimentacaoId }: AnexoAuditado): Retrato {
  return { anexoId, arquivoId, tipo, ...(movimentacaoId === null ? {} : { movimentacaoId }) };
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
