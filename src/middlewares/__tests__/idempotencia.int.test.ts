import { afterAll } from 'vitest';
import { Banco } from '../../infra/db/banco.js';
import { IdempotenciaRepository } from '../../infra/idempotencia/idempotencia.repository.js';
import { descreverMiddlewareDeIdempotencia } from './cenarios-de-idempotencia.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');

afterAll(async () => {
  await banco.encerrar();
});

descreverMiddlewareDeIdempotencia(
  'IdempotenciaRepository no Postgres',
  () => new IdempotenciaRepository(banco),
);
