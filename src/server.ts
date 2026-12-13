import { App } from './app.js';
import { Env } from './config/env.js';
import { montarContainer } from './container.js';

const env = Env.carregar(process.env);
const container = montarContainer(env);
container.redis?.conectar();
const servidor = new App(container).montar().listen(env.valores.PORT, () => {
  container.logger.info({ porta: env.valores.PORT }, 'API no ar');
});

async function encerrar(sinal: string): Promise<void> {
  container.logger.info({ sinal }, 'encerrando');
  servidor.close();
  await container.banco.encerrar();
  await container.redis?.fechar();
  await container.rastreador.encerrar();
}

process.once('SIGTERM', () => void encerrar('SIGTERM'));
process.once('SIGINT', () => void encerrar('SIGINT'));
