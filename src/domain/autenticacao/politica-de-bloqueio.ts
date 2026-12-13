const MAXIMO_FALHAS = 5;
const MINUTOS_BLOQUEIO = 15;
const MS_POR_MINUTO = 60_000;

/**
 * 5 falhas seguidas de login bloqueiam a conta por 15 min (`docs/02` §6; duração do ZGo,
 * `PoliticaDeBloqueio`). O login certo zera a contagem.
 */
export class PoliticaDeBloqueio {
  estaBloqueado(bloqueadoAte: Date | null, agora: Date): boolean {
    return bloqueadoAte !== null && bloqueadoAte > agora;
  }

  deveBloquear(falhasSeguidas: number): boolean {
    return falhasSeguidas >= MAXIMO_FALHAS;
  }

  /** Para o texto do aviso de bloqueio (D28). */
  get maximoDeFalhas(): number {
    return MAXIMO_FALHAS;
  }

  get minutosDeBloqueio(): number {
    return MINUTOS_BLOQUEIO;
  }

  bloqueioAte(agora: Date): Date {
    return new Date(agora.getTime() + MINUTOS_BLOQUEIO * MS_POR_MINUTO);
  }
}
