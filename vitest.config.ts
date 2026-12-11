import { defineConfig } from 'vitest/config';

export default defineConfig({
  // NestJS example uses legacy (parameter) decorators. tsconfigRaw replaces
  // tsconfig.json for esbuild, so repeat the settings that change emit.
  esbuild: {
    tsconfigRaw: {
      compilerOptions: {
        experimentalDecorators: true,
        target: 'ES2022',
        useDefineForClassFields: true,
        verbatimModuleSyntax: true,
      },
    },
  },
  resolve: {
    alias: [
      { find: /^comment2dm\/express$/, replacement: new URL('./src/adapters/express.ts', import.meta.url).pathname },
      { find: /^comment2dm\/fetch$/, replacement: new URL('./src/adapters/fetch.ts', import.meta.url).pathname },
      { find: /^comment2dm$/, replacement: new URL('./src/index.ts', import.meta.url).pathname },
    ],
  },
  test: {
    include: ['test/**/*.test.ts'],
  },
});
