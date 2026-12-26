import { z } from 'zod';

export const AGREGADO_DA_CONTA = 'conta';

/** Uma conta foi cadastrada (S6.F4, D88). Agregado: a conta. */
export const EVENTO_CONTA_CRIADA = 'conta.criada';

/** A conta recebeu a primeira transferência da vida dela (D88), mesmo que depois estornada. */
export const EVENTO_PRIMEIRA_TRANSFERENCIA = 'conta.primeira_transferencia';

/** Igual nos dois. Campo desconhecido é ignorado; campo novo, só opcional (há eventos na fila). */
export const PayloadDaConta = z.object({ autorId: z.uuid().nullable() });

export type PayloadDaConta = z.input<typeof PayloadDaConta>;
