// Testes de integração em partes paralelas, cada uma com banco próprio e descartável.
// Uso: node .claude/skills/testar-projeto/integracao.mjs [arquivo ou pasta ...]
// Sem argumento roda a suíte inteira. PARTES=<n> muda o paralelismo (padrão 4).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Sem .env, valem os valores locais do .env.example; variável já definida no ambiente tem preferência.
process.loadEnvFile(existsSync('.env') ? '.env' : '.env.example');

const CONTAINER = process.env.ZFLOW_CONTAINER_DB ?? 'zflow-db-1';
const CACHE = 'node_modules/.cache/zflow';
const TEMPOS = `${CACHE}/tempos-integracao.json`;
const CARGA_POR_ARQUIVO_MS = 4_500; // importação medida na S6.3: cerca de 180 s para 40 arquivos
const MS_POR_BYTE = 1.5; // só para arquivo ainda sem tempo medido
const ESPERA_DA_CONEXAO_S = '30'; // o Prisma desiste em 5 s, pouco com as partes abrindo juntas
const execucao = `${CACHE}/int-${process.pid}`;

const normalizar = (caminho) => caminho.replaceAll('\\', '/');
const lerJson = (caminho, padrao) => {
  try {
    return JSON.parse(readFileSync(caminho, 'utf8'));
  } catch {
    return padrao;
  }
};

function escolherArquivos(filtros) {
  const todos = readdirSync('src', { recursive: true })
    .map((caminho) => `src/${normalizar(caminho)}`)
    .filter((caminho) => caminho.includes('/__tests__/') && caminho.endsWith('.int.test.ts'))
    .sort();
  const alvos = filtros.map((f) => normalizar(f).replace(/^\.\//, ''));
  const semUso = alvos.filter((alvo) => !todos.some((arquivo) => arquivo.includes(alvo)));
  if (semUso.length > 0) throw new Error(`Nenhum teste de integração em: ${semUso.join(', ')}`);
  return alvos.length === 0 ? todos : todos.filter((a) => alvos.some((alvo) => a.includes(alvo)));
}

/** Do mais lento para o mais rápido, sempre na parte com menos trabalho. */
function dividir(arquivos, tempos, quantidade) {
  const peso = (a) => CARGA_POR_ARQUIVO_MS + (tempos[a] ?? statSync(a).size * MS_POR_BYTE);
  const partes = Array.from({ length: Math.min(quantidade, arquivos.length) }, () => ({ ms: 0, arquivos: [] }));
  for (const arquivo of [...arquivos].sort((a, b) => peso(b) - peso(a))) {
    const menor = partes.reduce((x, y) => (y.ms < x.ms ? y : x));
    menor.arquivos.push(arquivo);
    menor.ms += peso(arquivo);
  }
  return partes;
}

function exigirBancoLocal(nome) {
  const url = new URL(process.env[nome] ?? '');
  if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/zflow_teste') {
    throw new Error(`${nome} precisa apontar para o banco zflow_teste local`);
  }
  return url;
}

const sql = (comando) =>
  execFileSync('docker', ['exec', CONTAINER, 'sh', '-c', 'psql -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "$1"', '_', comando], { stdio: 'pipe' });

function urlDoBanco(url, banco) {
  const nova = Object.assign(new URL(url), { pathname: `/${banco}` });
  nova.searchParams.set('connect_timeout', ESPERA_DA_CONEXAO_S);
  return nova.href;
}

async function rodarParte(parte, i, urls) {
  const banco = `zflow_teste_v${process.pid}_${i}`;
  const log = `${execucao}/parte${i}.log`;
  const json = `${execucao}/parte${i}.json`;
  sql(`CREATE DATABASE ${banco} OWNER zflow_owner TEMPLATE template0`);
  try {
    // Banco descartável: o COMMIT não espera o disco. Sem isso, um checkpoint de 27 s estourou os 5 s das transações.
    sql(`ALTER DATABASE ${banco} SET synchronous_commit = off`);
    const env = { ...process.env, TEST_DATABASE_URL: urlDoBanco(urls.app, banco), TEST_DATABASE_URL_MIGRACAO: urlDoBanco(urls.dono, banco) };
    delete env.REDIS_URL;
    const saida = openSync(log, 'w');
    const args = ['node_modules/vitest/vitest.mjs', 'run', '--project', 'integracao', '--reporter=default', '--reporter=json', `--outputFile.json=${json}`, ...parte.arquivos];
    const codigo = await new Promise((ok, erro) => {
      spawn(process.execPath, args, { env, stdio: ['ignore', saida, saida] }).on('error', erro).on('close', ok);
    });
    return { codigo, log, relatorio: lerJson(json, null) };
  } finally {
    sql(`DROP DATABASE IF EXISTS ${banco} WITH (FORCE)`);
  }
}

function relatar(partes, resultados, arquivos, tempos) {
  const raiz = `${normalizar(resolve('.'))}/`;
  const vistos = new Set();
  let passaram = 0;
  let falhou = false;
  resultados.forEach(({ status, value, reason }, i) => {
    const relatorio = value?.relatorio;
    const ok = status === 'fulfilled' && value.codigo === 0 && relatorio !== null;
    falhou ||= !ok;
    passaram += relatorio?.numPassedTests ?? 0;
    console.log(`parte ${i + 1}: ${ok ? 'passou' : 'FALHOU'} · ${partes[i].arquivos.length} arquivos · log ${value?.log ?? String(reason)}`);
    for (const r of relatorio?.testResults ?? []) {
      const nome = normalizar(r.name).replace(raiz, '');
      vistos.add(nome);
      if (r.status === 'passed') tempos[nome] = Math.round(r.endTime - r.startTime);
      for (const t of r.assertionResults.filter((x) => x.status === 'failed')) {
        console.log(`  FALHA ${nome} > ${t.fullName}\n    ${(t.failureMessages[0] ?? '').split('\n')[0]}`);
      }
    }
  });
  const faltaram = arquivos.filter((a) => !vistos.has(a));
  if (faltaram.length > 0) console.log(`NÃO RODARAM: ${faltaram.join(', ')}`);
  writeFileSync(TEMPOS, JSON.stringify(tempos, null, 1));
  console.log(`total passaram: ${passaram} · arquivos: ${vistos.size}/${arquivos.length}`);
  return falhou || faltaram.length > 0 ? 1 : 0;
}

const arquivos = escolherArquivos(process.argv.slice(2));
const urls = { app: exigirBancoLocal('TEST_DATABASE_URL'), dono: exigirBancoLocal('TEST_DATABASE_URL_MIGRACAO') };
const tempos = lerJson(TEMPOS, {});
const partes = dividir(arquivos, tempos, Number(process.env.PARTES ?? 4));
mkdirSync(execucao, { recursive: true });
const resultados = await Promise.allSettled(partes.map((parte, i) => rodarParte(parte, i + 1, urls)));
process.exitCode = relatar(partes, resultados, arquivos, tempos);
