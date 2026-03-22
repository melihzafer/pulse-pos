import { defineConfig } from 'vitest/config';

// Node 24 + Vitest 1.x can mis-collect suites when using worker threads.
// Using forks is more reliable in this monorepo.
export default defineConfig({
  test: {
    pool: 'forks',
  },
});
