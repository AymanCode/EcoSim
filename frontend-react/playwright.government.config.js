import process from 'node:process'
import { defineConfig, devices } from '@playwright/test'

const python = process.env.ECOSIM_TEST_PYTHON || 'python'
const chromium = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
const baseURL = 'http://127.0.0.1:4187'

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/government.live.js',
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    launchOptions: chromium ? { executablePath: chromium } : {},
  },
  // Never reuse a running API. The fixture replaces every hosted transport.
  webServer: [
    {
      command: `"${python}" -B e2e/fixtures/offline_government.py`,
      url: 'http://127.0.0.1:8002/health',
      reuseExistingServer: false,
    },
    {
      command: `"${process.execPath}" node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4187 --strictPort`,
      url: baseURL,
      reuseExistingServer: false,
      env: { VITE_WS_URL: '' },
    },
  ],
})
