import type { CamposExtras } from '../../../infra/transicoes/tabelas-com-estado.js';

/** O banco só aceita bloqueio e confirmação na ativa, e só os da próxima data. */
export const SEM_BLOQUEIO = {
  bloqueio_codigo: null,
  duplicidade_confirmada_por: null,
  duplicidade_justificativa: null,
} as const satisfies CamposExtras;
