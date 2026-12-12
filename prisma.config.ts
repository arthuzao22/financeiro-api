// Configuração do Prisma CLI (migrate, db pull, generate, studio).
// Migrations rodam com o dono do schema; a API conecta com o usuário sujeito ao RLS (DATABASE_URL).
import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

if (existsSync('.env')) process.loadEnvFile('.env');

// Opcionais: `prisma generate` (postinstall, CI) roda sem banco; migrate e db pull exigem a URL.
const { DATABASE_URL_MIGRACAO: url, SHADOW_DATABASE_URL: shadowDatabaseUrl } = process.env;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    ...(url === undefined ? {} : { url }),
    ...(shadowDatabaseUrl === undefined ? {} : { shadowDatabaseUrl }),
  },
});
