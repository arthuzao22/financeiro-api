/** Até onde o download foi, para o diagnóstico se ele falhar. */
export interface AndamentoDoDownload {
  fase: 'conexao' | 'corpo';
  bytesRecebidos: number;
}

/**
 * Junta o fluxo, ou devolve nulo assim que passar de `maximoBytes`. Sair do laço no meio cancela o fluxo, e
 * o cancelamento encerra a conexão: o resto não é baixado.
 */
export async function bytesAteOLimite(
  fluxo: AsyncIterable<Uint8Array>,
  maximoBytes: number,
  andamento: AndamentoDoDownload,
): Promise<Uint8Array | null> {
  const pedacos: Uint8Array[] = [];
  andamento.fase = 'corpo';
  for await (const pedaco of fluxo) {
    andamento.bytesRecebidos += pedaco.length;
    if (andamento.bytesRecebidos > maximoBytes) return null;
    pedacos.push(pedaco);
  }
  return Buffer.concat(pedacos);
}
