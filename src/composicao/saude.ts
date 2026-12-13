import { VERSAO_API } from '../config/versao.js';
import type { ConexaoRedis } from '../infra/redis/conexao-redis.js';
import { SaudeController } from '../modules/saude/controllers/saude.controller.js';
import type { Base } from './base.js';

/** `redis: null` sem `REDIS_URL`; com ela, o health check mostra se o Valkey está pronto. */
export function montarSaude(banco: Base['banco'], redis: ConexaoRedis | null): SaudeController {
  return new SaudeController(banco, VERSAO_API, redis);
}
