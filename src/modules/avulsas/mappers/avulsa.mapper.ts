import { type AcaoDaAvulsaNoPainel, acoesDaAvulsa } from '../../../domain/baixas/acoes-da-movimentacao.js';
import type { TipoDeAvulsa } from '../../../domain/baixas/avulsa.js';
import type { Sentido } from '../../../domain/baixas/movimentacao.js';
import type { AtorDaTransicao } from '../../../domain/estados/tipos.js';
import type { EntradaLancarAvulsa } from '../validators/lancar-avulsa.validator.js';

export interface AvulsaDto {
  readonly id: string;
  /** Só a transferência tem par. */
  readonly parId: null;
  readonly tipo: TipoDeAvulsa;
  readonly sentido: Sentido;
  readonly contaId: string;
  readonly valor: string;
  readonly dataEfetiva: string;
  readonly descricao: string;
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
  readonly acoesPermitidas: readonly AcaoDaAvulsaNoPainel[];
}

export class AvulsaMapper {
  /** A recém-lançada ou a repetida, que já provou ser igual ao pedido e não estar estornada. */
  paraDto(
    { id, sentido }: { readonly id: string; readonly sentido: Sentido },
    { tipo, contaId, valor, dataEfetiva, descricao, categoriaId, centroDeCustoId }: EntradaLancarAvulsa,
    ator: AtorDaTransicao,
  ): AvulsaDto {
    return {
      id,
      parId: null,
      tipo,
      sentido,
      contaId,
      valor: valor.paraDecimal(),
      dataEfetiva: dataEfetiva.paraTexto(),
      descricao,
      categoriaId,
      centroDeCustoId,
      acoesPermitidas: acoesDaAvulsa({ estornada: false }, ator),
    };
  }
}
