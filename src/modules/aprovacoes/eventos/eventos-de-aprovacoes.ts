import { z } from 'zod';

/** Uma regra de aprovação foi gravada (S5.6b). Agregado: a regra. Só sai quando algo mudou de fato. */
export const EVENTO_REGRA_MUDOU = 'regra_aprovacao.mudou';
export const AGREGADO_DA_REGRA = 'regra_aprovacao';

/** Mudou `ativo`, sozinho ou com outros campos: `ativada` ou `desativada`. */
export const ACOES_NA_REGRA = ['criada', 'alterada', 'ativada', 'desativada'] as const;
export type AcaoNaRegra = (typeof ACOES_NA_REGRA)[number];

/**
 * Payload de `regra_aprovacao.mudou`: só ids. A empresa é a do evento. `versao` é a que a regra ficou
 * tendo: cada mudança sobe uma, então ela identifica o aviso. Campo desconhecido é ignorado: a API e o
 * worker podem estar em versões diferentes. Campo novo, só opcional (há eventos na fila).
 */
export const PayloadDaRegraMudou = z.object({
  acao: z.enum(ACOES_NA_REGRA),
  autorId: z.uuid().nullable(),
  versao: z.int().positive(),
});

export type PayloadDaRegraMudou = z.input<typeof PayloadDaRegraMudou>;
