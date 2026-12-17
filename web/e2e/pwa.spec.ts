import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';

test.describe('PWA desktop installability', () => {
  test('serves valid web manifest, properly sized PNG icons, and PWA metadata', async ({
    page,
    request,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Welcome to Alpha/ })).toBeVisible();

    // Verify head tags required for desktop & mobile PWA installability
    const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(manifestHref).toBe('/manifest.webmanifest');

    const appleTouchHref = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
    expect(appleTouchHref).toBe('/icons/apple-touch-icon.png');

    const themeColor = await page.locator('meta[name="theme-color"]').getAttribute('content');
    expect(themeColor).toBe('#edf0f7');

    // Verify manifest HTTP headers & schema
    const manifestRes = await request.get('/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    expect(manifestRes.headers()['content-type']).toContain('application/manifest+json');
    expect(manifestRes.headers()['cache-control']).toBe('no-cache');

    const manifest = await manifestRes.json();
    expect(manifest.id).toBe('/');
    expect(manifest.name).toBe('Alpha Income Management');
    expect(manifest.short_name).toBe('Alpha');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(Array.isArray(manifest.icons)).toBe(true);

    const iconPurposes = new Map<string, Set<string>>();
    for (const icon of manifest.icons as Array<{
      src: string;
      sizes: string;
      type: string;
      purpose?: string;
    }>) {
      const res = await request.get(icon.src);
      expect(res.status(), `icon ${icon.src} should load`).toBe(200);
      expect(res.headers()['content-type']).toBe('image/png');
      const png = PNG.sync.read(await res.body());
      const [declaredW, declaredH] = icon.sizes.split('x').map(Number);
      expect(png.width, `${icon.src} width`).toBe(declaredW);
      expect(png.height, `${icon.src} height`).toBe(declaredH);

      const purpose = icon.purpose || 'any';
      if (!iconPurposes.has(purpose)) iconPurposes.set(purpose, new Set());
      iconPurposes.get(purpose)!.add(icon.sizes);
    }

    // Required Chromium/Edge desktop PWA icon sizes
    expect(iconPurposes.get('any')?.has('192x192')).toBe(true);
    expect(iconPurposes.get('any')?.has('512x512')).toBe(true);
    expect(iconPurposes.get('maskable')?.has('192x192')).toBe(true);
    expect(iconPurposes.get('maskable')?.has('512x512')).toBe(true);

    // Verify Apple touch icon loads and is 180x180 PNG
    const appleRes = await request.get('/icons/apple-touch-icon.png');
    expect(appleRes.status()).toBe(200);
    expect(appleRes.headers()['content-type']).toBe('image/png');
    const applePng = PNG.sync.read(await appleRes.body());
    expect(applePng.width).toBe(180);
    expect(applePng.height).toBe(180);
  });

  test('registers service worker with root scope and never caches /api/* responses', async ({
    page,
    request,
  }) => {
    const swRes = await request.get('/sw.js');
    expect(swRes.status()).toBe(200);
    expect(swRes.headers()['content-type']).toContain('javascript');
    expect(swRes.headers()['cache-control']).toBe('no-cache');

    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Welcome to Alpha/ })).toBeVisible();

    const registration = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return {
        scope: reg.scope,
        activeScript: reg.active?.scriptURL || null,
        activeState: reg.active?.state || null,
      };
    });

    expect(registration.scope.endsWith('/')).toBe(true);
    expect(registration.activeScript).toMatch(/\/sw\.js$/);
    expect(registration.activeState).toBe('activated');

    // Reload so the activated SW actively controls the page during login & API requests
    await page.reload();
    await expect(page.getByRole('heading', { name: /Welcome to Alpha/ })).toBeVisible();

    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password').fill('admin');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Select Store' })).toBeVisible();
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(page.getByText('Number of Scripts')).toBeVisible();

    const cacheCheck = await page.evaluate(async () => {
      const cacheNames = await caches.keys();
      const cachedUrls: string[] = [];
      for (const name of cacheNames) {
        const cache = await caches.open(name);
        const reqs = await cache.keys();
        for (const req of reqs) {
          cachedUrls.push(new URL(req.url).pathname);
        }
      }
      return {
        controlled: Boolean(navigator.serviceWorker.controller),
        cacheNames,
        cachedUrls,
      };
    });

    expect(cacheCheck.controlled).toBe(true);
    expect(cacheCheck.cacheNames.some((n) => n.startsWith('alpha-pwa-static-'))).toBe(true);
    expect(cacheCheck.cachedUrls.some((u) => u.startsWith('/assets/'))).toBe(true);
    expect(cacheCheck.cachedUrls.some((u) => u.startsWith('/api/'))).toBe(false);
    expect(cacheCheck.cachedUrls.includes('/sw.js')).toBe(false);
    expect(cacheCheck.cachedUrls.includes('/manifest.webmanifest')).toBe(false);

    // Offline navigation fallback renders cleanly instead of browser error page
    await page.context().setOffline(true);
    try {
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Connection Unavailable' })).toBeVisible();
    } finally {
      await page.context().setOffline(false);
    }
  });

  test('syncs theme-color metadata with dark mode and exposes Install Desktop App when promptable', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Welcome to Alpha/ })).toBeVisible();

    // Sign in
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password').fill('admin');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(page.getByText('Number of Scripts')).toBeVisible();

    // Install button is hidden when browser has not fired beforeinstallprompt
    await page.getByLabel('Open user menu').click();
    await expect(page.getByTestId('menu-install-app')).toHaveCount(0);

    // Toggling dark mode updates <meta name="theme-color"> for PWA window titlebar
    await page.getByTestId('menu-dark-mode-toggle').click();
    expect(await page.locator('meta[name="theme-color"]').getAttribute('content')).toBe('#0f172a');
    await page.getByTestId('menu-dark-mode-toggle').click();
    expect(await page.locator('meta[name="theme-color"]').getAttribute('content')).toBe('#edf0f7');

    // Simulate Chromium firing beforeinstallprompt
    await page.evaluate(() => {
      (window as unknown as { __pwaPromptCalled?: boolean }).__pwaPromptCalled = false;
      const evt = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
        platforms: string[];
        prompt: () => Promise<void>;
        userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
      };
      evt.platforms = ['web'];
      evt.prompt = async () => {
        (window as unknown as { __pwaPromptCalled?: boolean }).__pwaPromptCalled = true;
      };
      evt.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });
      window.dispatchEvent(evt);
    });

    const installBtn = page.getByTestId('menu-install-app');
    await expect(installBtn).toBeVisible();
    await expect(installBtn).toContainText('Install Desktop App');
    await installBtn.click();

    const prompted = await page.evaluate(
      () => (window as unknown as { __pwaPromptCalled?: boolean }).__pwaPromptCalled
    );
    expect(prompted).toBe(true);
  });
});
