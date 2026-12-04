import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    include: ['src/**/*.{test,spec}.{ts,tsx,js,jsx}'],
    exclude: ['node_modules/**', 'dist/**', '.git/**'],
    setupFiles: ['src/__tests__/setup.ts'],
    // Integration suites register users with bcrypt(12) and issue many
    // sequential requests; the default 5s is too tight.
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
