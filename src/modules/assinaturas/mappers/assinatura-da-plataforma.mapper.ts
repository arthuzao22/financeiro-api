import type { TitularDaAssinatura } from '../../../domain/assinaturas/resolvedor-de-assinatura.js';
import type { Modulo } from '../../../domain/permissoes/modulos.js';
import type { AssinaturaGravada } from '../repositories/assinaturas-da-plataforma.repository.js';

/** O plano de uma assinatura, resumido. */
export interface PlanoResumidoDto {
  readonly id: string;
  readonly codigo: string;
  readonly nome: string;
}

/** Uma assinatura no painel da plataforma (inclui as condições e as observações internas). */
export interface AssinaturaDaPlataformaDto {
  readonly id: string;
  readonly titular: TitularDaAssinatura;
  readonly organizacaoId: string | null;
  readonly grupoId: string | null;
  readonly plano: PlanoResumidoDto;
  /** String decimal com 2 casas. */
  readonly mensalidade: string;
  readonly diaVencimento: number;
  readonly modulosExtra: readonly Modulo[];
  readonly vigenteDe: string;
  readonly vigenteAte: string | null;
  readonly observacoes: string | null;
  readonly criadaPor: string;
  readonly versao: number;
  readonly criadoEm: string;
  readonly atualizadoEm: string;
}

/** `GET .../assinaturas`: a que cobre hoje (no fuso do titular) e todas, da mais recente à mais antiga. */
export interface AssinaturasDoTitularDto {
  readonly vigente: AssinaturaDaPlataformaDto | null;
  readonly historico: readonly AssinaturaDaPlataformaDto[];
}

/** Campo a campo, nunca a linha do banco. Só o admin da plataforma vê este DTO. */
export class AssinaturaDaPlataformaMapper {
  paraDto(dados: AssinaturaGravada): AssinaturaDaPlataformaDto {
    return {
      id: dados.id,
      titular: dados.titular,
      organizacaoId: dados.organizacaoId,
      grupoId: dados.grupoId,
      plano: { ...dados.plano },
      mensalidade: dados.mensalidade.paraDecimal(),
      diaVencimento: dados.diaVencimento,
      modulosExtra: [...dados.modulosExtra],
      vigenteDe: dados.vigencia.de.paraTexto(),
      vigenteAte: dados.vigencia.ate?.paraTexto() ?? null,
      observacoes: dados.observacoes,
      criadaPor: dados.criadaPor,
      versao: dados.versao,
      criadoEm: dados.criadoEm.toISOString(),
      atualizadoEm: dados.atualizadoEm.toISOString(),
    };
  }

  paraHistorico(
    vigente: AssinaturaGravada | null,
    todas: readonly AssinaturaGravada[],
  ): AssinaturasDoTitularDto {
    return {
      vigente: vigente === null ? null : this.paraDto(vigente),
      historico: todas.map((dados) => this.paraDto(dados)),
    };
  }
}
