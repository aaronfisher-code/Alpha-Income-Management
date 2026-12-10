import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

function findLocalChromium(): string | undefined {
  const cacheDir = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (!fs.existsSync(cacheDir)) return undefined;
  const shellEntries = fs
    .readdirSync(cacheDir)
    .filter((d) => d.startsWith('chromium_headless_shell-'))
    .sort()
    .reverse();
  for (const entry of shellEntries) {
    const shell = path.join(cacheDir, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
    if (fs.existsSync(shell)) return shell;
  }
  const entries = fs.readdirSync(cacheDir).filter((d) => d.startsWith('chromium-')).sort().reverse();
  for (const entry of entries) {
    const candidate = path.join(cacheDir, entry, 'chrome-linux64', 'chrome');
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || findLocalChromium();

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: {
    timeout: 12_000,
  },
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    launchOptions: executablePath ? { executablePath } : undefined,
  },
  webServer: {
    command: 'ALPHA_MOCK_API=1 PORT=4173 node server/index.mjs',
    url: 'http://127.0.0.1:4173/api/client-config',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
