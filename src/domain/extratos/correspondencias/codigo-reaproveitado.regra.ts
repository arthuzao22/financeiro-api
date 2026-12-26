import type { LinhaGravada } from '../linha-gravada.js';
import type { LinhaLida } from '../linha-lida.js';
import type { RegraDeCorrespondencia, Veredito } from './regra-de-correspondencia.js';

/**
 * O código do banco já é de outra linha da conta, com data ou valor diferente (a igual saiu no passo 1). São
 * lançamentos distintos: a gravada não é ocupada e ainda pode casar com a linha dela, reenviada com outro
 * código.
 */
export class CodigoReaproveitadoRegra implements RegraDeCorrespondencia {
  readonly veredito: Veredito = { situacao: 'possivel_duplicada', motivo: 'codigo_reaproveitado' };
  private readonly porCodigo: ReadonlyMap<string | null, LinhaGravada>;

  constructor(gravadas: readonly LinhaGravada[]) {
    this.porCodigo = new Map(gravadas.map((gravada) => [gravada.fitid, gravada]));
  }

  casar({ fitid }: LinhaLida): LinhaGravada | null {
    return fitid === null ? null : (this.porCodigo.get(fitid) ?? null);
  }
}
