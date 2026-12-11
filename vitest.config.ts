import { defineConfig } from 'vitest/config';

export default defineConfig({
  // NestJS example uses legacy (parameter) decorators.
  esbuild: { tsconfigRaw: { compilerOptions: { experimentalDecorators: true } } },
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
