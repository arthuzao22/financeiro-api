import { z } from 'zod';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';

/**
 * Evento do outbox que pede a gravação de uma notificação (S2.8; primeiros usos na S5). O módulo
 * que publica grava o evento na transação dele, com `organizacao_id` = a empresa da notificação
 * (obrigatória: evento sem empresa é descartado); o worker grava uma linha por usuário com vínculo
 * ativo nela (`GravarNotificacao`). Aviso sem empresa só pelo worker (`avisarSemEmpresa`).
 */
export const EVENTO_NOTIFICAR = 'notificacao.criar';

/** Agregado do evento no outbox (o id é o de quem originou o aviso, ex.: o título). */
export const AGREGADO_DA_NOTIFICACAO = 'notificacao';

/**
 * Campo de `dados` que guarda a chave de deduplicação (a coluna gerada `deduplicacao` sai dele). É do
 * sistema: o payload não o manda em `dados` e o DTO não o mostra.
 */
export const CAMPO_DE_DEDUPLICACAO = 'deduplicacao';

const MAXIMO_DE_USUARIOS = 500;
const TAMANHO_MAXIMO_TIPO = 60;
const TAMANHO_MAXIMO_TITULO = 200;
const TAMANHO_MAXIMO_CORPO = 1000;
const TAMANHO_MAXIMO_CHAVE = 200;
const TAMANHO_MAXIMO_VALOR = 500;
const MAXIMO_DE_CAMPOS = 20;
const TAMANHO_MAXIMO_CAMPO = 60;

/** Tipo em `snake_case` (ex.: `aprovacao_pendente`): o painel escolhe o ícone e o link por ele. */
const TipoSchema = z
  .string()
  .max(TAMANHO_MAXIMO_TIPO)
  .regex(/^[a-z][a-z0-9_]*$/);

/** Só ids e textos curtos: nada de documento nem dado sensível. */
const DadosSchema = z
  .record(z.string().min(1).max(TAMANHO_MAXIMO_CAMPO), z.string().max(TAMANHO_MAXIMO_VALOR))
  .refine((dados) => Object.keys(dados).length <= MAXIMO_DE_CAMPOS, 'Campos demais em dados')
  .refine((dados) => !Object.hasOwn(dados, CAMPO_DE_DEDUPLICACAO), 'Campo reservado em dados');

/**
 * Payload de `notificacao.criar`. `organizacaoId`, se vier, precisa ser a empresa do evento (o
 * worker recusa outra). `chaveDeDeduplicacao`: o mesmo aviso (mesmo tipo, empresa e chave) nunca
 * é gravado duas vezes; sem ela, a chave é o id do evento (a entrega é pelo menos uma vez).
 */
export const PayloadDeNotificacao = z
  .object({
    organizacaoId: z.uuid().nullable().optional(),
    usuarioIds: z.array(z.uuid()).min(1).max(MAXIMO_DE_USUARIOS),
    tipo: TipoSchema,
    titulo: z.string().trim().min(1).max(TAMANHO_MAXIMO_TITULO),
    corpo: z.string().trim().max(TAMANHO_MAXIMO_CORPO).nullable().default(null),
    dados: DadosSchema.default({}),
    chaveDeDeduplicacao: z.string().min(1).max(TAMANHO_MAXIMO_CHAVE).optional(),
  })
  .strict();

export type PayloadDeNotificacao = z.input<typeof PayloadDeNotificacao>;

/** O payload de `notificacao.criar` pede a notificação numa empresa diferente da do evento: nunca é entregue. */
export class EmpresaDaNotificacaoDivergente extends ErroPermanenteDoEvento {
  constructor() {
    super(
      'EmpresaDaNotificacaoDivergente',
      'notificacao.criar: organizacaoId do payload diferente da empresa do evento',
    );
  }
}
