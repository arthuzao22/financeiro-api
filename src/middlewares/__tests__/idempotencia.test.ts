import { ArmazemDeIdempotenciaEmMemoria } from '../../infra/idempotencia/__tests__/armazem-de-idempotencia-em-memoria.js';
import { descreverMiddlewareDeIdempotencia } from './cenarios-de-idempotencia.js';

descreverMiddlewareDeIdempotencia('armazém em memória', () => new ArmazemDeIdempotenciaEmMemoria());
