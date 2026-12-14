// npm run db:seed: dados de demonstração no banco LOCAL (S1.8, docs/04 P07). Recusa produção e
// banco remoto antes de conectar. Saída: resumo no stdout, sem senha.
import { montarSeed } from './composicao/seed.js';
import { Banco } from './infra/db/banco.js';
import { ConfiguracaoDoSeed } from './infra/db/seed/configuracao-do-seed.js';
import { ErroDoSeed } from './infra/db/seed/erro-do-seed.js';
import { formatarResumo } from './infra/db/seed/resumo-do-seed.js';

async function principal(): Promise<void> {
  const configuracao = ConfiguracaoDoSeed.carregar(process.env);
  const banco = new Banco(configuracao.urlDoBanco);
  try {
    const resumo = await montarSeed(banco).executar(configuracao.senhaDosUsuarios());
    process.stdout.write(formatarResumo(resumo));
  } finally {
    await banco.encerrar();
  }
}

try {
  await principal();
} catch (erro) {
  const motivo = erro instanceof ErroDoSeed ? erro.message : `falha ao gravar (${String(erro)})`;
  process.stderr.write(`Seed recusado: ${motivo}\n`);
  process.exitCode = 1;
}
