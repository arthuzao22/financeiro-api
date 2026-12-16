import type { Papel } from '../../../domain/permissoes/catalogo.js';
import type { ArquivoNoSuporte, MembroNoSuporte } from '../repositories/suporte.repository.js';

export interface MembroDeSuporteDto {
  readonly id: string;
  readonly nome: string;
  readonly email: string;
  readonly papel: Papel;
  readonly status: MembroNoSuporte['status'];
  readonly criadoEm: string;
}

/** Só metadados: sem URL assinada e sem a chave do storage. */
export interface ArquivoDeSuporteDto {
  readonly id: string;
  readonly categoria: string;
  readonly mime: string;
  readonly tamanhoBytes: number;
  readonly enviadoPor: string | null;
  readonly confirmado: boolean;
  readonly confirmadoEm: string | null;
  readonly criadoEm: string;
}

/** O que o suporte da plataforma vê de uma empresa, campo a campo. */
export class SuporteMapper {
  paraMembro(membro: MembroNoSuporte): MembroDeSuporteDto {
    return {
      id: membro.id,
      nome: membro.nome,
      email: membro.email,
      papel: membro.papel,
      status: membro.status,
      criadoEm: membro.criadoEm.toISOString(),
    };
  }

  paraArquivo(arquivo: ArquivoNoSuporte): ArquivoDeSuporteDto {
    return {
      id: arquivo.id,
      categoria: arquivo.categoria,
      mime: arquivo.mime,
      tamanhoBytes: Number(arquivo.tamanhoBytes),
      enviadoPor: arquivo.enviadoPor,
      confirmado: arquivo.confirmadoEm !== null,
      confirmadoEm: arquivo.confirmadoEm?.toISOString() ?? null,
      criadoEm: arquivo.criadoEm.toISOString(),
    };
  }
}
