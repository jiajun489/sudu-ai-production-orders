import { defineConfig, devices } from '@playwright/test';
import { API_ENV, API_PORT, WEB_PORT } from './support/env.js';

export default defineConfig({
  testDir: './tests',
  // One shared database, and the delivery queue spans every open order: tests run one at a time,
  // each starting from an empty database (see the auto fixture in support/fixtures.js).
  workers: 1,
  fullyParallel: false,
  retries: 0, // a flaky test should fail loudly, not pass on its second try
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } }],
  webServer: [
    {
      command: 'node support/start-api.js',
      url: `http://localhost:${API_PORT}/api/orders`,
      env: API_ENV,
      reuseExistingServer: false,
    },
    {
      // --bypass-lock: Vite 8 refuses a second dev server per project, but this one is
      // deliberately separate (own port, own API), so it may run beside your normal `npm run dev`.
      command: `npm run dev -- --port ${WEB_PORT} --strictPort --bypass-lock`,
      cwd: '../frontend',
      url: `http://localhost:${WEB_PORT}`,
      env: { API_URL: `http://localhost:${API_PORT}` },
      reuseExistingServer: false,
    },
  ],
});
