// Verificação completa, as mesmas checagens do CI: estáticas em paralelo, depois unidade e integração.
// Uso: node .claude/skills/testar-projeto/verificar.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync } from 'node:fs';

// Sem .env, valem os valores locais do .env.example; variável já definida no ambiente tem preferência.
process.loadEnvFile(existsSync('.env') ? '.env' : '.env.example');

const LOGS = `node_modules/.cache/zflow/verificacao-${process.pid}`;
const LINHAS_DO_ERRO = 30;
const ESTATICAS = {
  'db-verificar': 'npm run db:verificar',
  audit: 'npm run audit',
  lint: 'npm run lint',
  typecheck: 'npm run typecheck',
  openapi: 'npm run openapi:verificar',
  prettier: 'npx prettier --check .',
  build: 'npm run build',
};
const INTEGRACAO = 'node .claude/skills/testar-projeto/integracao.mjs';

async function passo(nome, comando) {
  const inicio = Date.now();
  const log = `${LOGS}/${nome}.log`;
  const saida = openSync(log, 'w');
  const env = { ...process.env };
  delete env.REDIS_URL;
  const codigo = await new Promise((ok) => {
    spawn(comando, { shell: true, env, stdio: ['ignore', saida, saida] }).on('error', () => ok(1)).on('close', ok);
  });
  console.log(`${nome}: ${codigo === 0 ? 'passou' : 'FALHOU'} (${Math.round((Date.now() - inicio) / 1000)} s)`);
  const linhas = readFileSync(log, 'utf8').trimEnd().split('\n');
  if (codigo !== 0) console.log(linhas.slice(-LINHAS_DO_ERRO).join('\n'));
  else if (nome === 'unidade') console.log(linhas.filter((l) => /Tests|Test Files/.test(l)).join('\n'));
  else if (nome === 'integracao') console.log(linhas.at(-1));
  return codigo === 0;
}

mkdirSync(LOGS, { recursive: true });
const certos = await Promise.all(Object.entries(ESTATICAS).map(([nome, comando]) => passo(nome, comando)));
certos.push(await passo('unidade', 'npm test'));
certos.push(await passo('integracao', INTEGRACAO));
console.log(`logs em ${LOGS}`);
process.exitCode = certos.every(Boolean) ? 0 : 1;
