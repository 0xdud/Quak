module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
  },
  plugins: ['@typescript-eslint'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended', 'prettier'],
  env: {
    es2022: true,
    node: true,
  },
  ignorePatterns: [
    'node_modules',
    'dist',
    'build',
    '.expo',
    '**/node_modules/**',
    '**/dist/**',
    '**/build/**',
    '**/.expo/**',
  ],
  rules: {
    '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
    '@typescript-eslint/no-explicit-any': 'off',
  },
  overrides: [
    {
      // The guardrail for the ports-and-adapters layering: the domain layer
      // depends on nothing concrete. If this rule ever needs an exception, the
      // dependency is pointing the wrong way — invert it into a port instead.
      files: ['server/src/core/**/*.ts'],
      rules: {
        '@typescript-eslint/no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: [
                  '**/adapters',
                  '**/adapters/**',
                  '**/markets',
                  '**/markets/**',
                  'server/src/adapters/**',
                  'server/src/markets/**',
                ],
                message:
                  'core/ must not import from adapters/ or markets/. Define a port in core/ports.ts and inject the implementation.',
              },
            ],
          },
        ],
      },
    },
    {
      // Markets are configuration, not wiring: they may describe sources by id
      // but must not reach for an implementation.
      files: ['server/src/markets/**/*.ts'],
      rules: {
        '@typescript-eslint/no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['**/adapters', '**/adapters/**'],
                message:
                  'markets/ holds configuration only. Adapter wiring belongs in the composition root.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['app/**/*.{ts,tsx}'],
      extends: ['expo'],
      env: {
        node: true,
      },
    },
  ],
};
