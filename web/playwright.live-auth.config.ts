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
  testMatch: /auth-mtls-passkey\.spec\.ts/,
  timeout: 90_000,
  expect: {
    timeout: 15_000,
  },
  use: {
    baseURL: process.env.ALPHA_REMOTE_URL || 'https://app.alpha.test:8443',
    ignoreHTTPSErrors: true,
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: [
        '--host-resolver-rules=MAP app.alpha.test 127.0.0.1,MAP shop.alpha.test 127.0.0.1,MAP app.localhost 127.0.0.1,MAP shop.localhost 127.0.0.1',
      ],
    },
  },
});
