// Regras de código limpo (docs/04, Parte A.3), copiadas do ZGo.
// Nenhuma regra pode ser desligada com comentário `eslint-disable` (ver `noInlineConfig`).
import js from '@eslint/js';
import boundaries from 'eslint-plugin-boundaries';
import { importX } from 'eslint-plugin-import-x';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const camadas = [
  { type: 'testes', pattern: 'src/**/__tests__/**' },
  { type: 'status', pattern: 'src/shared/http/status-http.ts', mode: 'full' },
  { type: 'erros', pattern: 'src/shared/errors/**' },
  { type: 'domain', pattern: 'src/domain/**' },
  { type: 'shared', pattern: 'src/shared/**' },
  { type: 'config', pattern: 'src/config/**' },
  { type: 'infra', pattern: 'src/infra/**' },
  { type: 'middlewares', pattern: 'src/middlewares/**' },
  { type: 'modules', pattern: 'src/modules/**' },
  { type: 'openapi', pattern: 'src/openapi/**' },
  { type: 'jobs', pattern: 'src/jobs/**' },
  { type: 'composicao', pattern: 'src/composicao/**' },
  { type: 'realtime', pattern: 'src/realtime/**' },
  { type: 'raiz', pattern: 'src/*.ts', mode: 'file' },
];

// Quem pode importar quem. Tudo que não está aqui é proibido.
const base = ['status', 'erros'];
const dependenciasPermitidas = [
  { from: 'status', allow: [] },
  {
    from: 'testes',
    allow: [
      'testes',
      ...base,
      'domain',
      'shared',
      'config',
      'infra',
      'middlewares',
      'modules',
      'openapi',
      'realtime',
      'composicao',
      'raiz',
    ],
  },
  { from: 'erros', allow: base },
  { from: 'domain', allow: [...base, 'domain'] },
  { from: 'shared', allow: [...base, 'domain', 'shared'] },
  { from: 'config', allow: [...base, 'config'] },
  { from: 'infra', allow: [...base, 'domain', 'shared', 'config', 'infra'] },
  { from: 'middlewares', allow: [...base, 'domain', 'shared', 'config', 'infra', 'middlewares'] },
  { from: 'modules', allow: [...base, 'domain', 'shared', 'config', 'infra', 'middlewares', 'modules'] },
  { from: 'jobs', allow: [...base, 'infra', 'modules', 'jobs'] },
  { from: 'realtime', allow: [...base, 'shared', 'infra', 'middlewares', 'realtime'] },
  { from: 'openapi', allow: [...base, 'domain', 'shared', 'config', 'infra', 'modules', 'openapi'] },
  {
    from: 'composicao',
    allow: [
      ...base,
      'domain',
      'shared',
      'config',
      'infra',
      'middlewares',
      'modules',
      'jobs',
      'realtime',
      'composicao',
      'raiz',
    ],
  },
  {
    from: 'raiz',
    allow: [
      ...base,
      'domain',
      'shared',
      'config',
      'infra',
      'middlewares',
      'modules',
      'openapi',
      'realtime',
      'composicao',
      'raiz',
    ],
  },
];

const NUMEROS_LIVRES = [-1, 0, 1];

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      'scripts/**',
      '.claude/**',
      'eslint.config.js',
      'src/infra/db/generated/**',
    ],
  },
  { linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { boundaries, 'import-x': importX },
    settings: {
      'boundaries/elements': camadas,
      'boundaries/include': ['src/**/*.ts'],
      'import-x/resolver-next': [createTypeScriptImportResolver()],
      // O plugin de camadas resolve imports pelo formato antigo de configuração.
      'import/resolver': { typescript: { alwaysTryTypes: true } },
    },
    rules: {
      // Sem aninhamento
      'max-depth': ['error', 2],
      'max-nested-callbacks': ['error', 2],
      'no-else-return': ['error', { allowElseIf: false }],
      'no-lonely-if': 'error',
      'no-nested-ternary': 'error',
      complexity: ['error', 8],
      'max-lines-per-function': ['error', { max: 30, skipBlankLines: true, skipComments: true }],
      'max-params': ['error', 3],
      'max-classes-per-file': ['error', 1],

      // Sem gambiarra
      'no-magic-numbers': [
        'error',
        { ignore: NUMEROS_LIVRES, ignoreArrayIndexes: true, ignoreDefaultValues: true, enforceConst: true },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/ban-ts-comment': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      '@typescript-eslint/explicit-member-accessibility': ['error', { accessibility: 'no-public' }],
      '@typescript-eslint/explicit-function-return-type': ['error', { allowExpressions: true }],
      'no-console': 'error',
      // SQL sempre parametrizado (.claude/rules/banco-de-dados.md): templates $queryRaw/$executeRaw, nunca as versões Unsafe.
      'no-restricted-properties': [
        'error',
        { property: '$queryRawUnsafe', message: 'Use o template $queryRaw (parametrizado).' },
        { property: '$executeRawUnsafe', message: 'Use o template $executeRaw (parametrizado).' },
      ],
      eqeqeq: 'error',
      curly: ['error', 'multi-line'],

      // Estrutura
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      // Fábricas estáticas (Resposta.ok, Resposta.erro) são permitidas.
      '@typescript-eslint/no-extraneous-class': ['error', { allowStaticOnly: true }],
      'import-x/no-cycle': 'error',
      'import-x/no-default-export': 'error',
      'boundaries/element-types': ['error', { default: 'disallow', rules: dependenciasPermitidas }],
    },
  },
  {
    // Express exige 4 parâmetros para reconhecer um middleware de erro.
    files: ['src/middlewares/erros.ts'],
    rules: { 'max-params': ['error', 4] },
  },
  {
    // Testes: descrições longas e valores literais são legítimos.
    files: ['**/__tests__/**/*.ts', 'test/**/*.ts'],
    rules: {
      'no-magic-numbers': 'off',
      'max-lines-per-function': 'off',
      'max-nested-callbacks': ['error', 3],
    },
  },
  {
    files: ['vitest.config.ts', 'prisma.config.ts'],
    rules: { 'import-x/no-default-export': 'off', 'boundaries/element-types': 'off' },
  },
);
