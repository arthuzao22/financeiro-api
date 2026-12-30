import { type AcaoDaAvulsaNoPainel, acoesDaAvulsa } from '../../../domain/baixas/acoes-da-movimentacao.js';
import type { AtorDaTransicao } from '../../../domain/estados/tipos.js';
import type { TransferenciaLancada } from '../../movimentacoes/services/livro-das-avulsas.service.js';
import type { EntradaTransferir } from '../validators/transferir.validator.js';

export interface PernaDto {
  readonly id: string;
  readonly contaId: string;
}

export interface TransferenciaDto {
  readonly parId: string;
  readonly saida: PernaDto;
  readonly entrada: PernaDto;
  readonly valor: string;
  readonly dataEfetiva: string;
  readonly descricao: string;
  readonly acoesPermitidas: readonly AcaoDaAvulsaNoPainel[];
}

export class TransferenciaMapper {
  /** A recém-lançada ou a repetida, que já provou ser igual ao pedido e não estar estornada. */
  paraDto(
    { parId, saidaId, entradaId }: TransferenciaLancada,
    pedida: EntradaTransferir,
    ator: AtorDaTransicao,
  ): TransferenciaDto {
    return {
      parId,
      saida: { id: saidaId, contaId: pedida.contaOrigemId },
      entrada: { id: entradaId, contaId: pedida.contaDestinoId },
      valor: pedida.valor.paraDecimal(),
      dataEfetiva: pedida.dataEfetiva.paraTexto(),
      descricao: pedida.descricao,
      acoesPermitidas: acoesDaAvulsa({ estornada: false, conciliada: false }, ator),
    };
  }
}
