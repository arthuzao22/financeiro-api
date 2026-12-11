import { defineConfig } from 'vitest/config';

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
        },
      },
    ],
  },
});
