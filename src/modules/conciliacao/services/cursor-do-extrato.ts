import { z } from 'zod';
import { CursorTipado } from '../../../shared/http/cursor-tipado.js';
import { DataSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import type { PosicaoNoExtrato } from '../../extratos/services/linhas-pendentes.service.js';

/** O extrato anda por (data, id), do mais novo para o mais antigo. */
export const cursorDoExtrato = new CursorTipado<PosicaoNoExtrato>(
  z.object({ data: DataSchema, id: UuidSchema }).strict(),
);
