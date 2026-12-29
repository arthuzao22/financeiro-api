import type { Tx } from '../../../infra/db/banco.js';
import type {
  AlvosDaEmpresa,
  BuscaDeParcelas,
  CondicaoDeParcelas,
  ParcelaAConciliar,
  ParcelasAConciliarRepository,
} from '../repositories/parcelas-a-conciliar.repository.js';

export type { CondicaoDeParcelas, ParcelaAConciliar };

export interface ParcelasDoAlvo {
  readonly condicoes: readonly CondicaoDeParcelas[];
  /** Havia mais parcelas a olhar que o máximo: as condições não são todas. */
  readonly cortadas: boolean;
}

/** As parcelas como a conciliação as usa, na transação de quem chama. Só leitura. */
export class ParcelasAConciliarService {
  constructor(private readonly parcelas: ParcelasAConciliarRepository) {}

  /** As que podem ter o valor de cada alvo, na ordem deles; quem chama confere o valor. */
  async contar(tx: Tx, busca: AlvosDaEmpresa, maximoPorAlvo: number): Promise<readonly ParcelasDoAlvo[]> {
    const lidas = await this.parcelas.contar(tx, busca, maximoPorAlvo + 1);
    return busca.alvos.map((_, alvo) => {
      const condicoes = lidas.filter((lida) => lida.alvo === alvo);
      const olhadas = condicoes.reduce((soma, { quantas }) => soma + quantas, 0);
      return { condicoes, cortadas: olhadas > maximoPorAlvo };
    });
  }

  /** Uma lista por alvo, na ordem deles. */
  async dosAlvos(tx: Tx, busca: BuscaDeParcelas): Promise<readonly (readonly ParcelaAConciliar[])[]> {
    return busca.chaves.length === 0 ? busca.alvos.map(() => []) : this.parcelas.dosAlvos(tx, busca);
  }
}
