import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const certsDir = path.resolve(__dirname, '../../docker/certs');
const REMOTE_URL = process.env.ALPHA_REMOTE_URL || 'https://app.alpha.test:8443';
const SHOP_URL = process.env.ALPHA_SHOP_URL || 'https://shop.alpha.test:8444';

function mtlsCurl(args: string[]): string {
  return execFileSync(
    'curl',
    [
      '-fsS',
      '--cacert',
      path.join(certsDir, 'server-ca.crt'),
      '--resolve',
      'shop.alpha.test:8444:127.0.0.1',
      '--cert',
      path.join(certsDir, 'shop-pc-1.crt'),
      '--key',
      path.join(certsDir, 'shop-pc-1.key'),
      ...args,
    ],
    { encoding: 'utf8' }
  );
}

function mtlsStatus(args: string[]): number {
  const out = execFileSync(
    'curl',
    [
      '-sS',
      '-o',
      '/dev/null',
      '-w',
      '%{http_code}',
      '--cacert',
      path.join(certsDir, 'server-ca.crt'),
      '--resolve',
      'shop.alpha.test:8444:127.0.0.1',
      '--cert',
      path.join(certsDir, 'shop-pc-1.crt'),
      '--key',
      path.join(certsDir, 'shop-pc-1.key'),
      ...args,
    ],
    { encoding: 'utf8' }
  );
  return Number(out.trim());
}

test.describe('Containerized mTLS + Passkey + Remote Triage E2E', () => {
  test.skip(!process.env.ALPHA_LIVE_AUTH_TEST, 'Set ALPHA_LIVE_AUTH_TEST=1 to run against live Docker stack');

  test('full remote Passkey enrollment, Document AI session, mTLS gating, and temporary shop fallback', async ({
    browser,
  }) => {
    const cookieJar = path.join(os.tmpdir(), `alpha-mtls-${Date.now()}.cookies`);

    try {
      // 1. Admin signs in on authorized mTLS shop PC and creates a one-time Passkey invite for test_owner
      const loginJson = mtlsCurl([
        '-c',
        cookieJar,
        '-X',
        'POST',
        '-H',
        'Content-Type: text/plain',
        '--data',
        'AlphaPass123!',
        `${SHOP_URL}/api/users/test_owner/verify-password`,
      ]);
      const owner = JSON.parse(loginJson);
      expect(owner.username).toBe('test_owner');
      expect(owner.password).toBe('[REDACTED]');

      // Verify Document AI works over the mTLS shop session cookie
      const shopDocStatus = mtlsStatus(['-b', cookieJar, `${SHOP_URL}/api/document-ai/stores/1/drive/status`]);
      expect(shopDocStatus).toBe(200);

      // Create one-time Passkey invite for test_owner
      const inviteJson = mtlsCurl([
        '-b',
        cookieJar,
        '-X',
        'POST',
        '-H',
        'Content-Type: application/json',
        '--data',
        JSON.stringify({ userId: owner.userID, deviceLabel: 'Owner MacBook', expiresInMinutes: 30 }),
        `${SHOP_URL}/api/web-auth/invites`,
      ]);
      const invite = JSON.parse(inviteJson);
      expect(invite.token).toBeTruthy();

      // 2. Remote browser context (no mTLS cert) with a real CTAP2 Virtual WebAuthn Authenticator
      const remoteContext = await browser.newContext({ ignoreHTTPSErrors: true });
      const remotePage = await remoteContext.newPage();

      const cdp = await remoteContext.newCDPSession(remotePage);
      await cdp.send('WebAuthn.enable');
      await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: {
          protocol: 'ctap2',
          transport: 'internal',
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });

      // Verify remote login page hides password and username inputs and requires Passkey
      await remotePage.goto(REMOTE_URL);
      await expect(remotePage.getByTestId('remote-device-badge')).toBeVisible();
      await expect(remotePage.getByTestId('passkey-signin-btn')).toBeVisible();
      await expect(remotePage.locator('input[type="password"]')).toHaveCount(0);
      await expect(remotePage.locator('input[type="text"]')).toHaveCount(0);

      // Verify direct API password call from remote device is blocked (403)
      const remotePwStatus = await remotePage.evaluate(async () => {
        const res = await fetch('/api/users/test_staff/verify-password', {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: 'AlphaPass123!',
        });
        return res.status;
      });
      expect(remotePwStatus).toBe(403);

      // 3. Owner opens the one-time Passkey invite link and enrolls their device
      await remotePage.goto(`${REMOTE_URL}/enroll?token=${encodeURIComponent(invite.token)}`);
      await expect(remotePage.getByText('Test Owner')).toBeVisible();
      await remotePage.getByTestId('enroll-passkey-btn').click();

      // Multi-store picker appears for test_owner (2 stores from backup DB)
      await expect(remotePage.getByRole('heading', { name: 'Select Store' })).toBeVisible();
      await remotePage.getByRole('button', { name: 'OK' }).click();
      await expect(remotePage.getByText('Number of Scripts')).toBeVisible();

      // 4. Reload browser -> /api/auth/me restores session from MySQL without dropping login
      await remotePage.reload();
      await expect(remotePage.getByText('Number of Scripts')).toBeVisible();

      // 5. Verify Document AI Settings page loads cleanly with Passkey-issued X-Alpha-Session
      const docStatusPromise = remotePage.waitForResponse(
        (r) => r.url().includes('/api/document-ai/stores/1/drive/status') && r.status() === 200
      );
      await remotePage.getByTestId('nav-settingsButton').click();
      await docStatusPromise;
      await expect(remotePage.getByRole('heading', { name: /Google Drive/i }).first()).toBeVisible();

      // 6. Verify My Passkeys modal shows "Owner MacBook"
      await remotePage.getByLabel('Open user menu').click();
      await remotePage.getByTestId('menu-my-passkeys').click();
      await expect(remotePage.getByRole('dialog', { name: 'My Passkeys' })).toBeVisible();
      await expect(remotePage.getByText('Owner MacBook').first()).toBeVisible();
      await remotePage.getByRole('dialog', { name: 'My Passkeys' }).getByRole('button', { name: 'Close' }).last().click();

      // 7. Logout and sign back in using discoverable Passkey (without typing username!)
      await remotePage.getByLabel('Open user menu').click();
      await remotePage.getByRole('button', { name: /Logout/ }).click();
      await expect(remotePage.getByTestId('remote-device-badge')).toBeVisible();

      await remotePage.getByTestId('passkey-signin-btn').click();
      await expect(remotePage.getByRole('heading', { name: 'Select Store' })).toBeVisible();
      await remotePage.getByRole('button', { name: 'OK' }).click();
      await expect(remotePage.getByText('Test Owner')).toBeVisible();

      // 8. Enable requirePasskeyAlways on test_owner -> blocks owner password login even on mTLS shop PC
      const setStrictStatus = await remotePage.evaluate(async (uid) => {
        const res = await fetch(`/api/web-auth/users/${uid}/settings`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ requirePasskeyAlways: true }),
        });
        return res.status;
      }, owner.userID);
      expect(setStrictStatus).toBe(204);

      const ownerShopPwBlocked = mtlsStatus([
        '-X',
        'POST',
        '-H',
        'Content-Type: text/plain',
        '--data',
        'AlphaPass123!',
        `${SHOP_URL}/api/users/test_owner/verify-password`,
      ]);
      expect(ownerShopPwBlocked).toBe(403);

      // Standard staff can STILL sign in with password on the mTLS shop PC
      const staffShopPwAllowed = mtlsStatus([
        '-X',
        'POST',
        '-H',
        'Content-Type: text/plain',
        '--data',
        'AlphaPass123!',
        `${SHOP_URL}/api/users/test_staff/verify-password`,
      ]);
      expect(staffShopPwAllowed).toBe(200);

      // Turn requirePasskeyAlways back off
      await remotePage.evaluate(async (uid) => {
        await fetch(`/api/web-auth/users/${uid}/settings`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ requirePasskeyAlways: false }),
        });
      }, owner.userID);

      // 9. Remote Triage from Home: owner creates a 24h Temporary Shop PC Override
      await remotePage.getByLabel('Open user menu').click();
      await remotePage.getByTestId('menu-shop-fallback').click();
      await expect(remotePage.getByRole('dialog', { name: 'Temporary Shop PC Override' })).toBeVisible();
      await remotePage.getByRole('button', { name: 'Create Link' }).click();
      const fallbackUrl = await remotePage.getByTestId('shop-fallback-url').inputValue();
      expect(fallbackUrl).toContain('/shop-fallback?token=');

      // Simulate a shop PC whose mTLS cert broke hitting the remote URL with the fallback link
      const brokenShopContext = await browser.newContext({ ignoreHTTPSErrors: true });
      const brokenShopPage = await brokenShopContext.newPage();
      await brokenShopPage.goto(fallbackUrl);
      await expect(brokenShopPage.getByText(/Temporary shop computer access enabled/i)).toBeVisible();
      await brokenShopPage.getByRole('button', { name: 'Continue to Alpha Sign In' }).click();

      // Password form is now unlocked with amber Temporary Shop Access badge!
      await expect(brokenShopPage.getByTestId('shop-device-badge')).toContainText('Temporary Shop Access');
      await brokenShopPage.getByLabel('Username').fill('test_staff');
      await brokenShopPage.getByLabel('Password').fill('AlphaPass123!');
      await brokenShopPage.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(brokenShopPage.getByText('Number of Scripts')).toBeVisible();

      // Owner revokes the temporary override from home
      await remotePage.getByRole('dialog', { name: 'Temporary Shop PC Override' }).getByRole('button', { name: 'Revoke' }).first().click();
      await expect(remotePage.getByText('No active temporary overrides.')).toBeVisible();

      // Staff logs out on the fallback browser -> immediately reverts to Passkey-only!
      await brokenShopPage.getByLabel('Open user menu').click();
      await brokenShopPage.getByRole('button', { name: /Logout/ }).click();
      await brokenShopPage.reload();
      await expect(brokenShopPage.getByTestId('remote-device-badge')).toBeVisible();
      await expect(brokenShopPage.locator('input[type="password"]')).toHaveCount(0);

      await brokenShopContext.close();
      await remoteContext.close();
    } finally {
      if (fs.existsSync(cookieJar)) fs.unlinkSync(cookieJar);
    }
  });
});
