import type { AvisoDeAprovacao, AvisoPronto, ContextoDoAviso } from './aviso-de-aprovacao.js';

/** O excesso aprovado, a quem refaz a baixa: só manda pagar se o teto ainda vale na hora da entrega. */
export class AvisoDeExcessoAprovado implements AvisoDeAprovacao {
  constructor(
    private readonly comTeto: AvisoDeAprovacao,
    private readonly semTeto: AvisoDeAprovacao,
  ) {}

  montar(contexto: ContextoDoAviso): AvisoPronto | null {
    return (contexto.tetoDerrubado ? this.semTeto : this.comTeto).montar(contexto);
  }
}
