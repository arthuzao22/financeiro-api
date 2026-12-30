import type { AvulsaDto } from '../../avulsas/services/lancamento-de-avulsa.service.js';
import type { ConciliacaoDto } from './conciliacao.mapper.js';

export interface CriadaPelaLinhaDto {
  readonly movimentacao: AvulsaDto;
  readonly conciliacao: ConciliacaoDto;
}

export class CriacaoPelaLinhaMapper {
  /** Já nasce conciliada, e conciliada não se estorna (D83 k): nenhuma ação na movimentação. */
  paraDto(movimentacao: AvulsaDto, conciliacao: ConciliacaoDto): CriadaPelaLinhaDto {
    return { movimentacao: { ...movimentacao, acoesPermitidas: [] }, conciliacao };
  }
}
