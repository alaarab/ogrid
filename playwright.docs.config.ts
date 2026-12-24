import { defineConfig, devices } from '@playwright/test';

// The data validation spec opens the docs through this URL.
process.env.OGRID_DOCS_URL ??= 'http://127.0.0.1:3000/ogrid';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  retries: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:3000/ogrid/',
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    viewport: { width: 1280, height: 800 },
  },
  projects: [
    {
      name: 'docs-homepage',
      testMatch: ['docsHomepage.spec.ts'],
    },
    // The spec picks the demo's UI kit from the project name.
    ...['react-radix', 'react-fluent'].map((name) => ({ name, testMatch: ['dataValidation.spec.ts'], grep: /built docs/ })),
  ],
  webServer: {
    command: 'npm run serve -w @alaarab/ogrid-docs -- --host 127.0.0.1 --port 3000',
    port: 3000,
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
