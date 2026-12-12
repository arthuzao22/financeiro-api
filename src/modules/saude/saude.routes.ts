import { Router } from 'express';
import type { SaudeController } from './controllers/saude.controller.js';

export function rotasSaude(controller: SaudeController): Router {
  return Router().get('/', controller.verificar);
}
