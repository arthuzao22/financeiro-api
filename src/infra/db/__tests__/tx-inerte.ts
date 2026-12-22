import { PrismaPg } from '@prisma/adapter-pg';
import type { Tx } from '../banco.js';
import { PrismaClient } from '../generated/client.js';

/** Uma `Tx` que nunca conecta: para testes de unidade em que os repositórios são falsos. */
export function txInerte(): Tx {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: 'postgresql://inerte:1/nenhum' }) });
}
