import type { IndiceDeGravadas } from '../indice-de-gravadas.js';
import type { LinhaGravada } from '../linha-gravada.js';
import type { LinhaLida } from '../linha-lida.js';
import type { RegraDeCorrespondencia, Veredito } from './regra-de-correspondencia.js';

export interface GravadasPorCodigo {
  readonly comCodigo: IndiceDeGravadas;
  readonly semCodigo: IndiceDeGravadas;
}

/**
 * Falta o código do banco em ao menos um dos lados, e a chave coincide. A linha sem código prefere a gravada
 * que tem: as gravadas sem código são as únicas que servem às linhas com código.
 */
export class SemCodigoRegra implements RegraDeCorrespondencia {
  constructor(
    readonly veredito: Veredito,
    private readonly gravadas: GravadasPorCodigo,
    private readonly chave: (linha: LinhaLida) => string,
  ) {}

  casar(linha: LinhaLida): LinhaGravada | null {
    const chave = this.chave(linha);
    const comCodigo = linha.fitid === null ? this.gravadas.comCodigo.retirar(chave) : null;
    return comCodigo ?? this.gravadas.semCodigo.retirar(chave);
  }
}
