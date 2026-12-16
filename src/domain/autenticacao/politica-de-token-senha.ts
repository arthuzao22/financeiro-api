const MS_POR_SEGUNDO = 1000;
const SEGUNDOS_POR_MINUTO = 60;
const MS_POR_MINUTO = SEGUNDOS_POR_MINUTO * MS_POR_SEGUNDO;
const MINUTOS_POR_HORA = 60;
/** Valores do ZGo (`PoliticaDeTokenSenha`): redefinição 30 min; convite 48 h. */
const MINUTOS_REDEFINICAO = 30;
const MINUTOS_CONVITE = 2880;
/** Verificação do e-mail do autocadastro (S2.5, D38): 48 h, como o convite. */
const MINUTOS_VERIFICACAO_DE_EMAIL = 2880;
/** Contra e-mail em massa para a mesma pessoa: 1 link a cada 2 min e no máximo 5 por hora. */
const MINUTOS_ENTRE_REDEFINICOES = 2;
const REDEFINICOES_POR_HORA = 5;
/** D32 (l): teto global de e-mails de convite por destinatário (todas as empresas) em 24 h. */
const CONVITES_POR_DESTINATARIO_POR_DIA = 10;
const HORAS_POR_DIA = 24;

/** Todas as finalidades do CHECK de `tokens_senha` (`verificar_email`: autocadastro, S2.5). */
export const FINALIDADES_TOKEN_SENHA = ['redefinir_senha', 'convite', 'verificar_email'] as const;
export type FinalidadeGravada = (typeof FINALIDADES_TOKEN_SENHA)[number];

/** Finalidades que a aplicação emite (todas as do CHECK desde a S2.5). */
export type FinalidadeTokenSenha = FinalidadeGravada;

const MINUTOS_POR_FINALIDADE: Readonly<Record<FinalidadeTokenSenha, number>> = {
  redefinir_senha: MINUTOS_REDEFINICAO,
  convite: MINUTOS_CONVITE,
  verificar_email: MINUTOS_VERIFICACAO_DE_EMAIL,
};

/** Links de redefinição do usuário que a política consulta antes de emitir outro. */
export interface HistoricoDeRedefinicoes {
  /** Criação do link pendente (não usado nem anulado) mais recente; null se não há. */
  readonly ultimaPendenteCriadaEm: Date | null;
  /** Links criados desde `inicioDaJanela(agora)`, usados, anulados ou não. */
  readonly emitidasNaJanela: number;
}

/** Validade do link de senha (uso único: o consumo é no banco) e ritmo da redefinição. */
export class PoliticaDeTokenSenha {
  expiraEm(finalidade: FinalidadeTokenSenha, agora: Date): Date {
    return new Date(agora.getTime() + this.minutos(finalidade) * MS_POR_MINUTO);
  }

  minutos(finalidade: FinalidadeTokenSenha): number {
    return MINUTOS_POR_FINALIDADE[finalidade];
  }

  /** Início da janela de 1 h do teto de links de redefinição. */
  inicioDaJanela(agora: Date): Date {
    return new Date(agora.getTime() - MINUTOS_POR_HORA * MS_POR_MINUTO);
  }

  /** Não emite se há link pendente com menos de 2 min ou se já saíram 5 na última hora. */
  podeEmitirRedefinicao(historico: HistoricoDeRedefinicoes, agora: Date): boolean {
    if (historico.emitidasNaJanela >= REDEFINICOES_POR_HORA) return false;
    const { ultimaPendenteCriadaEm: ultima } = historico;
    return (
      ultima === null || agora.getTime() - ultima.getTime() >= this.segundosEntreRedefinicoes * MS_POR_SEGUNDO
    );
  }

  /** Início da janela de 24 h do teto de convites por destinatário. */
  inicioDaJanelaDoConvite(agora: Date): Date {
    return new Date(agora.getTime() - HORAS_POR_DIA * MINUTOS_POR_HORA * MS_POR_MINUTO);
  }

  /** Não emite outro convite se o destinatário já recebeu 10 nas últimas 24 h (D32 (l)). */
  podeEmitirConvite(emitidosNaJanela: number): boolean {
    return emitidosNaJanela < CONVITES_POR_DESTINATARIO_POR_DIA;
  }

  /** O intervalo mínimo; a retentativa do envio espera mais que isso (senão a regra a barraria). */
  get segundosEntreRedefinicoes(): number {
    return MINUTOS_ENTRE_REDEFINICOES * SEGUNDOS_POR_MINUTO;
  }
}
