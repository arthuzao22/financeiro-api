// npm run openapi: grava contrato/openapi.json. Com --verificar, só confere se o arquivo está em dia (CI).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { criarLogger } from '../infra/logger.js';
import { contratoEmTexto } from './contrato.js';

const PASTA = new URL('../../contrato/', import.meta.url);
const ARQUIVO = new URL('openapi.json', PASTA);
const logger = criarLogger('info');

async function lerAtual(): Promise<string> {
  const texto = await readFile(ARQUIVO, 'utf8').catch(() => '');
  return texto.replace(/\r\n/g, '\n');
}

async function executar(): Promise<void> {
  const contrato = contratoEmTexto();
  if (!process.argv.includes('--verificar')) {
    await mkdir(PASTA, { recursive: true });
    await writeFile(ARQUIVO, contrato);
    logger.info({ arquivo: 'contrato/openapi.json' }, 'contrato gerado');
    return;
  }
  if ((await lerAtual()) === contrato) return;
  logger.error('contrato/openapi.json desatualizado: rode npm run openapi e commite');
  process.exitCode = 1;
}

await executar();
