import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { ROTA_LANCAR_AVULSA } from './lancar-avulsa.openapi.js';
import { ROTA_TRANSFERIR } from './transferir.openapi.js';

/** O dinheiro que anda sem título (S6.8c, S6.8d); o estorno fica em `baixas`. */
export const ROTAS_AVULSAS: readonly RotaDocumentada[] = [ROTA_TRANSFERIR, ROTA_LANCAR_AVULSA];
