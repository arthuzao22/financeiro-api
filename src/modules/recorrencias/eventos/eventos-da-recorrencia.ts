import { z } from 'zod';

/** Igual ao nome da máquina: é o agregado de `recorrencia.status_alterado`. */
export const AGREGADO_DA_RECORRENCIA = 'recorrencia';

/** Uma escrita deixou a próxima data no prazo (S8.4, D117 i). Agregado: a recorrência; sem payload. */
export const EVENTO_A_GERAR = 'recorrencia.a_gerar';
export const FILA_GERAR_UMA = 'recorrencias.gerar-uma';

/** Os dados do job: só ids. */
export const PedidoDeGerarUma = z.object({ organizacaoId: z.uuid(), id: z.uuid() });
