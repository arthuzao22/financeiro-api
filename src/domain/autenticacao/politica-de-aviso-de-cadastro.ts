const MS_POR_HORA = 3_600_000;
const HORAS_POR_DIA = 24;
/**
 * S2.5 (revisão de segurança): teto de avisos do autocadastro (`cadastro_conta_existente` e
 * `cadastro_documento_existente`) por destinatário em 24 h. Mais baixo que o do convite (10, D32
 * (l)): o aviso nasce de um formulário público, sem sessão.
 */
const AVISOS_POR_DESTINATARIO_POR_DIA = 5;

/**
 * Quantos avisos do autocadastro um destinatário recebe por dia. A contagem é dos pedidos do mesmo
 * tipo para o mesmo destinatário na janela, **incluindo o que está sendo enviado**: com mais de 5,
 * o worker descarta.
 */
export class PoliticaDeAvisoDeCadastro {
  inicioDaJanela(agora: Date): Date {
    return new Date(agora.getTime() - HORAS_POR_DIA * MS_POR_HORA);
  }

  podeEnviar(pedidosNaJanela: number): boolean {
    return pedidosNaJanela <= AVISOS_POR_DESTINATARIO_POR_DIA;
  }

  get maximoPorDia(): number {
    return AVISOS_POR_DESTINATARIO_POR_DIA;
  }
}
