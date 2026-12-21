import type { ArquivoGravado } from '../repositories/arquivos.repository.js';

/** O arquivo como a API mostra: sem chave do storage, sem empresa e sem quem enviou. */
export interface ArquivoDto {
  readonly id: string;
  readonly categoria: string;
  readonly mime: string;
  readonly tamanhoBytes: number;
  readonly confirmado: boolean;
  readonly confirmadoEm: string | null;
  readonly criadoEm: string;
}

/** O arquivo como a API mostra (também dentro do anexo do título, S4.8). */
export function arquivoParaDto(arquivo: ArquivoGravado): ArquivoDto {
  return {
    id: arquivo.id,
    categoria: arquivo.categoria,
    mime: arquivo.mime,
    tamanhoBytes: Number(arquivo.tamanhoBytes),
    confirmado: arquivo.confirmadoEm !== null,
    confirmadoEm: arquivo.confirmadoEm?.toISOString() ?? null,
    criadoEm: arquivo.createdAt.toISOString(),
  };
}

export class ArquivoMapper {
  paraDto(arquivo: ArquivoGravado): ArquivoDto {
    return arquivoParaDto(arquivo);
  }
}
