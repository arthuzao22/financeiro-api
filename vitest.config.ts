import { defineConfig } from 'vitest/config';

/** Cada teste faz dezenas de requisições no Postgres real; o padrão (5 s) falhava em máquina lenta. */
const TEMPO_DO_TESTE_DE_INTEGRACAO_MS = 30_000;

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['src/**/__tests__/**/*.test.ts'],
          exclude: ['src/**/__tests__/**/*.int.test.ts'],
        },
      },
      {
        test: {
          name: 'integracao',
          include: ['src/**/__tests__/**/*.int.test.ts'],
          globalSetup: ['test/preparar-banco-de-teste.ts'],
          fileParallelism: false,
          testTimeout: TEMPO_DO_TESTE_DE_INTEGRACAO_MS,
        },
      },
    ],
  },
});
