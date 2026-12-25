import { z } from 'zod';
import { TIPOS_DE_ANEXO, type TipoDeAnexo } from '../../../domain/titulos/anexos-do-titulo.js';
import type { NotaFiscal } from '../../../domain/titulos/nota-fiscal.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { ArquivoGravado } from '../../arquivos/repositories/arquivos.repository.js';

/** Um anexo ativo do título, com o arquivo (S4.8, D58 k). */
export interface DadosDoAnexo {
  readonly id: string;
  readonly tipo: TipoDeAnexo;
  readonly arquivo: ArquivoGravado;
  /** A baixa que o comprovante prova; nulo no anexo comum (D74 i). */
  readonly movimentacaoId: string | null;
  readonly vinculadoEm: Date;
  readonly vinculadoPor: string;
}

/** A nota fiscal do título como gravada (D58 c). */
export interface DadosDaNotaFiscal extends NotaFiscal {
  readonly id: string;
  /** Último que registrou ou corrigiu. */
  readonly registradaPor: string;
  /** Primeiro registro (`created_at`). */
  readonly registradaEm: Date;
  /** Última gravação (`updated_at`). */
  readonly atualizadaEm: Date;
  readonly versao: number;
}

export const LinhaDoAnexo = z.object({
  id: z.uuid(),
  tipo: z.enum(TIPOS_DE_ANEXO),
  movimentacao_id: z.uuid().nullable(),
  vinculado_em: z.date(),
  vinculado_por: z.uuid(),
  arquivo_id: z.uuid(),
  organizacao_id: z.uuid(),
  chave_storage: z.string(),
  mime: z.string(),
  tamanho_bytes: z.bigint(),
  categoria: z.string(),
  enviado_por: z.uuid().nullable(),
  confirmado_em: z.date().nullable(),
  arquivo_criado_em: z.date(),
});

export function anexoDe(linha: z.infer<typeof LinhaDoAnexo>): DadosDoAnexo {
  return {
    id: linha.id,
    tipo: linha.tipo,
    movimentacaoId: linha.movimentacao_id,
    vinculadoEm: linha.vinculado_em,
    vinculadoPor: linha.vinculado_por,
    arquivo: {
      id: linha.arquivo_id,
      organizacaoId: linha.organizacao_id,
      chaveStorage: linha.chave_storage,
      mime: linha.mime,
      tamanhoBytes: linha.tamanho_bytes,
      categoria: linha.categoria,
      enviadoPor: linha.enviado_por,
      confirmadoEm: linha.confirmado_em,
      createdAt: linha.arquivo_criado_em,
    },
  };
}

/** As colunas de `LinhaDaNota` (a leitura do detalhe e a trava da correção). */
export const COLUNAS_DA_NOTA = Prisma.sql`
  id, numero, emitida_em::text AS emitida_em, codigo_verificacao, link, pdf_arquivo_id, xml_arquivo_id,
  registrada_por, created_at AS registrada_em, updated_at AS atualizada_em, versao`;

export const LinhaDaNota = z.object({
  id: z.uuid(),
  numero: z.string(),
  emitida_em: z.string(),
  codigo_verificacao: z.string().nullable(),
  link: z.string().nullable(),
  pdf_arquivo_id: z.uuid().nullable(),
  xml_arquivo_id: z.uuid().nullable(),
  registrada_por: z.uuid(),
  registrada_em: z.date(),
  atualizada_em: z.date(),
  versao: z.number().int(),
});

export function notaDe(linha: z.infer<typeof LinhaDaNota>): DadosDaNotaFiscal {
  return {
    id: linha.id,
    numero: linha.numero,
    emitidaEm: DataDeNegocio.deTexto(linha.emitida_em),
    codigoVerificacao: linha.codigo_verificacao,
    link: linha.link,
    pdfArquivoId: linha.pdf_arquivo_id,
    xmlArquivoId: linha.xml_arquivo_id,
    registradaPor: linha.registrada_por,
    registradaEm: linha.registrada_em,
    atualizadaEm: linha.atualizada_em,
    versao: linha.versao,
  };
}
