import type { Candidata } from './candidata.js';
import type { Concorrente } from './concorrentes.js';
import type { PontosDoTexto } from './criterios/texto-semelhante.criterio.js';
import { FOLGA_PARA_ALTA, MAXIMO_POR_LINHA, MINIMO_PARA_ALTA } from './pesos-da-conciliacao.js';

export interface Nota {
  readonly candidata: Candidata;
  readonly pontos: number;
  /** Sem os do nome parcial. */
  readonly firmes: number;
}

/**
 * As melhores de uma linha, sem guardar as outras: delas só importam as duas maiores notas, para a folga.
 * Recebe as concorrentes na ordem de `Concorrentes.da`; em pontos iguais, fica a que veio antes.
 */
export class MelhoresDaLinha {
  private readonly melhores: Nota[] = [];
  private maior = 0;
  private segundaMaior = 0;

  adicionar({ candidata, pontos: doPar }: Concorrente, texto: PontosDoTexto): void {
    const pontos = doPar + texto.pontos;
    // A estornada não conta: o dinheiro dela já voltou (D83 k). O estorno conta.
    if (candidata.grupo !== 'movimentacao_estornada') this.contarParaAFolga(pontos);
    const lugar = this.lugarDe(candidata, pontos);
    if (lugar >= MAXIMO_POR_LINHA) return;
    this.melhores.splice(lugar, 0, { candidata, pontos, firmes: doPar + texto.firmes });
    this.melhores.length = Math.min(this.melhores.length, MAXIMO_POR_LINHA);
  }

  /** Da melhor para a pior. */
  notas(): readonly Nota[] {
    return this.melhores;
  }

  /**
   * Pontos e folga bastam para confiança alta. O nome parcial não ajuda a própria candidata, mas o de uma
   * rival conta contra ela.
   */
  destaca({ candidata, pontos, firmes }: Nota): boolean {
    const rival = pontos === this.maior ? this.segundaMaior : this.maior;
    return candidata.aceitaAlta && firmes >= MINIMO_PARA_ALTA && firmes - rival >= FOLGA_PARA_ALTA;
  }

  private contarParaAFolga(pontos: number): void {
    if (pontos <= this.segundaMaior) return;
    this.segundaMaior = Math.min(pontos, this.maior);
    this.maior = Math.max(pontos, this.maior);
  }

  /** Depois das de grupo anterior e das de mesmo grupo com os mesmos pontos ou mais. */
  private lugarDe({ grupo }: Candidata, pontos: number): number {
    let lugar = this.melhores.length;
    while (lugar > 0) {
      const anterior = this.melhores[lugar - 1];
      if (anterior?.candidata.grupo !== grupo || anterior.pontos >= pontos) return lugar;
      lugar -= 1;
    }
    return lugar;
  }
}
