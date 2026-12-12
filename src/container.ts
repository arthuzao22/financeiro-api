import { montarBase, type Base } from './composicao/base.js';
import { montarSaude } from './composicao/saude.js';
import type { Env } from './config/env.js';
import type { SaudeController } from './modules/saude/controllers/saude.controller.js';

/** Tudo que a aplicação usa, montado uma única vez. */
export interface Container extends Base {
  readonly controllers: {
    readonly saude: SaudeController;
  };
}

export function montarContainer(env: Env): Container {
  const base = montarBase(env);
  return { ...base, controllers: { saude: montarSaude(base) } };
}
