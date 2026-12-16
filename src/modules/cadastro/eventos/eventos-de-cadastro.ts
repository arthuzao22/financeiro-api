import { z } from 'zod';

/** Fila do pg-boss que avisa a plataforma de um cadastro confirmado (S2.5). */
export const FILA_NOTIFICAR_PLATAFORMA_CADASTRO = 'notificar-plataforma-cadastro';

/** Dados do job: a empresa pendente e quem confirmou (só ids). */
export const PedidoDeNotificacaoDeCadastro = z
  .object({ organizacaoId: z.uuid(), usuarioId: z.uuid() })
  .strict();

/** Tipo da notificação gravada para cada admin da plataforma. */
export const TIPO_NOTIFICACAO_CADASTRO = 'cadastro_confirmado';
