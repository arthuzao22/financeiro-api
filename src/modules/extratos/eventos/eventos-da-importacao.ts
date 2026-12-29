import { z } from 'zod';

/** Igual ao nome da máquina: é o agregado de `importacao.status_alterado`. */
export const AGREGADO_DA_IMPORTACAO = 'importacao';

/** O arquivo foi pedido e falta ler (S7.3b). Só ids: nada do extrato passa pelo outbox nem pela fila. */
export const EVENTO_IMPORTACAO_CRIADA = 'importacao.criada';
export const FILA_PROCESSAR_EXTRATO = 'extratos.processar';
/** Acabadas as tentativas da outra, com os mesmos dados. */
export const FILA_ENCERRAR_LEITURA = 'extratos.encerrar';

/** `usuarioId` é quem pediu: o job lê em nome dele. */
export const PayloadDaImportacaoCriada = z.object({ usuarioId: z.uuid() });
export type PayloadDaImportacaoCriada = z.infer<typeof PayloadDaImportacaoCriada>;

export const PedidoDeProcessamento = z.object({
  importacaoId: z.uuid(),
  organizacaoId: z.uuid(),
  usuarioId: z.uuid(),
});
export type PedidoDeProcessamento = z.infer<typeof PedidoDeProcessamento>;
