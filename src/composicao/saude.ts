import { VERSAO_API } from '../config/versao.js';
import { SaudeController } from '../modules/saude/controllers/saude.controller.js';
import type { Base } from './base.js';

/** O Valkey entra no health check quando a conexão existir (S0.9); até lá, `redis: null`. */
export function montarSaude({ banco }: Pick<Base, 'banco'>): SaudeController {
  return new SaudeController(banco, VERSAO_API);
}
