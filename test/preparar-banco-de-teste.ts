// Global setup dos testes de integração: recria o schema do banco de teste e aplica as migrations do Prisma.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const PRISMA_CLI = fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url));

function exigirVariavel(nome: string): string {
  const valor = process.env[nome];
  if (valor === undefined || valor === '') throw new Error(`Defina ${nome} (veja .env.example)`);
  return valor;
}

export async function setup(): Promise<void> {
  const urlDono = exigirVariavel('TEST_DATABASE_URL_MIGRACAO');
  exigirVariavel('TEST_DATABASE_URL');
  const cliente = new pg.Client({ connectionString: urlDono });
  await cliente.connect();
  await cliente.query('drop schema if exists public cascade; create schema public;');
  await cliente.end();
  execFileSync(process.execPath, [PRISMA_CLI, 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL_MIGRACAO: urlDono },
    stdio: 'pipe',
  });
}
