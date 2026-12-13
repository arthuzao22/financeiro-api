const MS_POR_MINUTO = 60_000;
const MS_POR_HORA = 3_600_000;
const HORAS_POR_DIA = 24;
const HORAS_SEM_USO = 12;
const DIAS_DURACAO_MAXIMA = 7;
const MINUTOS_ENTRE_TOQUES = 5;

/**
 * Sessão web (cookie `sid`), igual ao painel do ZGo (`docs/02` §6): cai depois de 12 h sem uso
 * (expiração deslizante) e dura no máximo 7 dias desde o login. A revogação e o `expira_em` são
 * conferidos no banco (`auth_sessao_por_token`); aqui fica a inatividade.
 */
export class PoliticaDeSessao {
  /** Duração máxima, também usada no `maxAge` do cookie. */
  static readonly DURACAO_MAXIMA_MS = DIAS_DURACAO_MAXIMA * HORAS_POR_DIA * MS_POR_HORA;

  expiraEm(criadaEm: Date): Date {
    return new Date(criadaEm.getTime() + PoliticaDeSessao.DURACAO_MAXIMA_MS);
  }

  /** Ainda dentro da janela de inatividade. */
  estaEmUso(ultimoUsoEm: Date, agora: Date): boolean {
    return agora.getTime() - ultimoUsoEm.getTime() < HORAS_SEM_USO * MS_POR_HORA;
  }

  /** Evita um UPDATE por requisição: o último uso só é gravado a cada 5 min. */
  precisaRegistrarUso(ultimoUsoEm: Date, agora: Date): boolean {
    return agora.getTime() - ultimoUsoEm.getTime() >= MINUTOS_ENTRE_TOQUES * MS_POR_MINUTO;
  }
}
