import type { Ator } from '../../../domain/permissoes/ator.js';
import { ErroPermissao, ErroRegra } from '../../../shared/errors/index.js';
import { exigirJustificativa } from '../../../shared/validators/justificativa.js';
import type { PossiveisDuplicidades, TituloMapper } from '../mappers/titulo.mapper.js';

const PERMISSAO_DE_CONFIRMAR = 'titulos.confirmar_duplicidade';

/** O que a criação e a edição trazem sobre a confirmação da RN-07b. */
export interface PedidoDeConfirmacao {
  readonly confirmarDuplicidade: boolean;
  readonly justificativa?: string | undefined;
}

/** Quem confirma e quem detalha as existentes no 422. */
export interface QuemConfirma {
  readonly ator: Ator;
  readonly mapper: TituloMapper;
}

/**
 * D52 (h), também na edição (D54 j): confirmar exige a permissão (403) e a justificativa (422);
 * sem confirmar, nula. Conferido fora da transação.
 */
export function justificativaDaConfirmacao(ator: Ator, pedido: PedidoDeConfirmacao): string | null {
  if (!pedido.confirmarDuplicidade) return null;
  if (!ator.pode(PERMISSAO_DE_CONFIRMAR)) {
    throw new ErroPermissao('sem_permissao', { permissao: PERMISSAO_DE_CONFIRMAR });
  }
  return exigirJustificativa(pedido.justificativa);
}

/**
 * RN-07b: existentes sem confirmação → 422 `possivel_duplicidade` (nada gravado). Com confirmação
 * devolve as existentes (talvez nenhuma), para a auditoria; sem confirmação e sem existentes, `null`.
 */
export function existentesConfirmadas(
  possiveis: PossiveisDuplicidades,
  justificativa: string | null,
  quem: QuemConfirma,
): PossiveisDuplicidades | null {
  if (justificativa !== null) return possiveis;
  if (possiveis.existentes.length === 0) return null;
  throw new ErroRegra('possivel_duplicidade', {
    ...quem.mapper.existentesParaDetalhes(possiveis, quem.ator),
  });
}
