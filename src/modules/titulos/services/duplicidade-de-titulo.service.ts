import type { Tx } from '../../../infra/db/banco.js';
import { ErroConflito } from '../../../shared/errors/index.js';
import type { PossiveisDuplicidades } from '../mappers/titulo.mapper.js';
import type { ConsultaDeDuplicidade, ParcelasRepository } from '../repositories/parcelas.repository.js';
import type { TitulosRepository } from '../repositories/titulos.repository.js';

/** D52 (g): até 20 existentes no detalhe; a 21ª só diz que há mais. */
export const MAXIMO_DE_EXISTENTES = 20;

export type PedidoDeDuplicidade = Omit<ConsultaDeDuplicidade, 'limite'>;

/**
 * Duplicidade do título (RN-07a e RN-07b), na transação de quem chama. A RN-07a também é barrada
 * pelo banco (`titulos_linha_digitavel_uk`); conferir antes dá o 409 antes do 422 da RN-07b.
 */
export class DuplicidadeDeTituloService {
  constructor(
    private readonly titulos: TitulosRepository,
    private readonly parcelas: ParcelasRepository,
  ) {}

  /** RN-07a: linha num título não cancelado da empresa → 409 `linha_digitavel_duplicada`. */
  async conferirLinha(tx: Tx, organizacaoId: string, digitos: string): Promise<void> {
    if (await this.titulos.linhaEmUso(tx, organizacaoId, digitos)) {
      throw new ErroConflito('linha_digitavel_duplicada');
    }
  }

  /** RN-07b: as parcelas existentes com o mesmo tipo, pessoa, valor e vencimento. */
  async possiveis(tx: Tx, pedido: PedidoDeDuplicidade): Promise<PossiveisDuplicidades> {
    const linhas = await this.parcelas.possiveisDuplicidades(tx, {
      ...pedido,
      limite: MAXIMO_DE_EXISTENTES + 1,
    });
    return {
      existentes: linhas.slice(0, MAXIMO_DE_EXISTENTES),
      haMais: linhas.length > MAXIMO_DE_EXISTENTES,
    };
  }
}
