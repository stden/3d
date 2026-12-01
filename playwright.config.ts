import { existsSync } from 'node:fs';
import { chromium, defineConfig } from '@playwright/test';

const E2E_PORT = Number(process.env.E2E_PORT ?? 4190);
const BASE_URL = `http://127.0.0.1:${E2E_PORT}`;

function resolveChromeExecutable(): string | undefined {
  const pwPath = chromium.executablePath();
  if (pwPath && existsSync(pwPath)) return pwPath;
  for (const fallback of [
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ]) {
    if (existsSync(fallback)) return fallback;
  }
  return undefined;
}

const executablePath = resolveChromeExecutable();

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    headless: true,
    viewport: { width: 1280, height: 720 },
    trace: 'retain-on-failure',
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  webServer: {
    command: 'node tests/e2e/test-server.mjs',
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
