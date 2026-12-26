import type { IndiceDeGravadas } from '../indice-de-gravadas.js';
import type { LinhaGravada } from '../linha-gravada.js';
import type { LinhaLida } from '../linha-lida.js';
import type { RegraDeCorrespondencia, Veredito } from './regra-de-correspondencia.js';

/** As duas linhas têm código do banco, e a chave coincide. */
export class ComCodigoRegra implements RegraDeCorrespondencia {
  constructor(
    readonly veredito: Veredito,
    private readonly gravadas: IndiceDeGravadas,
    private readonly chave: (linha: LinhaLida, fitid: string) => string,
  ) {}

  casar(linha: LinhaLida): LinhaGravada | null {
    return linha.fitid === null ? null : this.gravadas.retirar(this.chave(linha, linha.fitid));
  }
}
