const MS_POR_MINUTO = 60_000;
const MINUTOS_POR_HORA = 60;
const HORAS_POR_DIA = 24;
/** D32 (l): convites (novos + reenvios) por empresa. */
const CONVITES_POR_HORA = 30;
const CONVITES_POR_DIA = 200;
/** D32 (l): reenvio para o mesmo vínculo (empresa + e-mail). */
const MINUTOS_ENTRE_REENVIOS = 10;
const REENVIOS_POR_DIA = 5;

/** Convites e reenvios da empresa nas janelas de 1 h e 24 h. */
export interface ConvitesDaEmpresa {
  readonly naHora: number;
  readonly noDia: number;
}

/** O que já saiu para o mesmo vínculo. */
export interface ReenviosDoVinculo {
  /** Último convite ou reenvio; null se nenhum. */
  readonly ultimoEm: Date | null;
  /** Reenvios nas últimas 24 h (o convite original não conta). */
  readonly noDia: number;
}

/**
 * Ritmo do `POST /equipe/convites` (D32 (l)): 30 por hora e 200 por dia por empresa, contando
 * convites e reenvios; o mesmo vínculo só é reenviado a cada 10 min e até 5 vezes por dia.
 * Janelas deslizantes a partir de `agora`.
 */
export class PoliticaDeRitmoDoConvite {
  inicioDaHora(agora: Date): Date {
    return new Date(agora.getTime() - MINUTOS_POR_HORA * MS_POR_MINUTO);
  }

  inicioDoDia(agora: Date): Date {
    return new Date(agora.getTime() - HORAS_POR_DIA * MINUTOS_POR_HORA * MS_POR_MINUTO);
  }

  empresaPodeConvidar(convites: ConvitesDaEmpresa): boolean {
    return convites.naHora < CONVITES_POR_HORA && convites.noDia < CONVITES_POR_DIA;
  }

  podeReenviar(reenvios: ReenviosDoVinculo, agora: Date): boolean {
    if (reenvios.noDia >= REENVIOS_POR_DIA) return false;
    const { ultimoEm } = reenvios;
    return (
      ultimoEm === null || agora.getTime() - ultimoEm.getTime() >= MINUTOS_ENTRE_REENVIOS * MS_POR_MINUTO
    );
  }
}
