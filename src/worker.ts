// npm run worker: processo separado da API que roda os jobs agendados e as varreduras (outbox).
import { montarBase } from './composicao/base.js';
import { montarWorker } from './composicao/worker.js';
import { Env } from './config/env.js';

const env = Env.carregar(process.env);
// Só a base (banco, log, rastreador): sem rotas, limitadores nem Valkey, nada abre socket além do banco.
const container = montarBase(env);
const { logger, banco, rastreador } = container;
const { agendador, jobs, tarefas, varreduras } = montarWorker(container);

// As filas sobem antes da varredura do outbox, que enfileira nelas.
await agendador.iniciar(jobs, tarefas);
for (const varredura of varreduras) varredura.iniciar();
logger.info({ jobs: jobs.length, filas: tarefas.length, varreduras: varreduras.length }, 'worker no ar');

async function encerrar(sinal: string): Promise<void> {
  logger.info({ sinal }, 'encerrando worker');
  for (const varredura of varreduras) await varredura.parar();
  await agendador.parar();
  await banco.encerrar();
  await rastreador.encerrar();
  logger.info('worker encerrado');
}

process.once('SIGTERM', () => void encerrar('SIGTERM'));
process.once('SIGINT', () => void encerrar('SIGINT'));
