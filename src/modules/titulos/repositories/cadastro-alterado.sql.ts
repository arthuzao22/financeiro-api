import { Prisma } from '../../../infra/db/generated/client.js';

/**
 * D79: o título (`t`) passou por aprovação e os dados de pagamento da pessoa (`p`) não são mais os da
 * primeira. Só o booleano sai do banco, nunca as versões. O tipo e o status ficam com `aviso-de-cadastro.ts`.
 */
export const DADOS_DE_PAGAMENTO_MUDARAM = Prisma.sql`
  (t.aprovado_em IS NOT NULL AND p.versao_pagamento IS DISTINCT FROM t.pessoa_versao_aprovada)`;
