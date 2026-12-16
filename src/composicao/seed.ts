// Composição do seed local (S1.8, docs/04 P07): os `new` do `ExecutorDeSeed` ficam só aqui.
import { PoliticaDeSenha } from '../domain/autenticacao/politica-de-senha.js';
import type { Banco } from '../infra/db/banco.js';
import { ExecutorDeSeed } from '../infra/db/seed/executor-de-seed.js';
import { RepositorioDoSeed } from '../infra/db/seed/repositorio-do-seed.js';
import { HasherDeSenha } from '../infra/seguranca/hasher-de-senha.js';
import { montarCopiaDoModelo } from './plano-de-contas.js';

export function montarSeed(banco: Banco): ExecutorDeSeed {
  return new ExecutorDeSeed({
    banco,
    hasher: new HasherDeSenha(),
    politica: new PoliticaDeSenha(),
    repositorio: new RepositorioDoSeed(),
    planoDeContas: montarCopiaDoModelo(),
  });
}
