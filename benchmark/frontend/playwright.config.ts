import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4174';

export default defineConfig({
  testDir: './e2e',
  use: { baseURL, ...devices['Desktop Chrome'] },
  webServer: {
    command: 'pnpm run dev --host 127.0.0.1 --port 4174 --strictPort',
    url: baseURL,
  },
});
