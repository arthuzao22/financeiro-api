import { z } from 'zod';
import { ACOES_DA_SOLICITACAO } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import { MOTIVOS_DA_SOLICITACAO } from '../repositories/solicitacoes.repository.js';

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

/**
 * Uma categoria ou um centro de custo mudou de lugar e saiu do alcance de regra ativa (P-49, D68).
 * Agregado: `categoria` ou `centro_custo`; `versao` é a que ele ficou tendo e identifica o aviso.
 */
export const EVENTO_ALCANCE_REDUZIDO = 'regra_aprovacao.alcance_reduzido';

/** Só ids. Campo desconhecido é ignorado; campo novo, só opcional (há eventos na fila). */
export const PayloadDoAlcanceReduzido = z.object({
  autorId: z.uuid().nullable(),
  versao: z.int().positive(),
});

export type PayloadDoAlcanceReduzido = z.input<typeof PayloadDoAlcanceReduzido>;

/**
 * Uma solicitação de aprovação foi aberta (S5.6c): abrir não é transição, então o executor não publica.
 * Agregado: a solicitação.
 */
export const EVENTO_APROVACAO_ABERTA = 'aprovacao.aberta';

/** Só ids. Campo desconhecido é ignorado; campo novo, só opcional (há eventos na fila). */
export const PayloadDaAprovacaoAberta = z.object({
  motivo: z.enum(MOTIVOS_DA_SOLICITACAO),
  autorId: z.uuid().nullable(),
});

export type PayloadDaAprovacaoAberta = z.input<typeof PayloadDaAprovacaoAberta>;

/** Publicado pelo `ExecutorDeTransicao` a cada ação da máquina, com `{ acao, de, para }`. */
export const EVENTO_STATUS_DA_APROVACAO = 'aprovacao.status_alterado';

/** Do payload do executor, só o que os avisos usam. */
export const PayloadDoStatusDaAprovacao = z.object({ acao: z.enum(ACOES_DA_SOLICITACAO) });
