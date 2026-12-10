import { test, expect, type Page } from '@playwright/test';

async function loginAsAdmin(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Welcome to Alpha/ })).toBeVisible();
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Select Store' })).toBeVisible();
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByText('Number of Scripts')).toBeVisible();
}

function parseRgb(str: string): [number, number, number, number] | null {
  const m = str.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] !== undefined ? Number(m[4]) : 1];
}

function relLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/**
 * Inspects visible UI surfaces and text on the current screen in dark mode to ensure:
 * 1. No bright light-theme container backgrounds leaked (except PDF paper canvas).
 * 2. Core containers, tables, inputs, and cards have dark surfaces and legible light text.
 */
async function assertDarkModeSurfaceIntegrity(page: Page, screenName: string) {
  const report = await page.evaluate(() => {
    const parseColor = (str: string): [number, number, number, number] | null => {
      const m = str.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
      if (!m) return null;
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] !== undefined ? Number(m[4]) : 1];
    };
    const lum = (r: number, g: number, b: number) => {
      const lin = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    };

    const leakedLightSurfaces: Array<{ tag: string; cls: string; bg: string; w: number; h: number }> = [];
    const lowContrastTexts: Array<{ tag: string; text: string; fg: string; bg: string; ratio: number }> = [];

    const resolveBg = (el: Element): [number, number, number] => {
      let cur: Element | null = el;
      while (cur) {
        const bg = parseColor(getComputedStyle(cur).backgroundColor);
        if (bg && bg[3] > 0.85) return [bg[0], bg[1], bg[2]];
        cur = cur.parentElement;
      }
      return [22, 29, 49];
    };

    const all = Array.from(document.querySelectorAll('*'));
    for (const el of all) {
      if (!(el instanceof HTMLElement)) continue;
      const rect = el.getBoundingClientRect();
      if (
        rect.width < 2 ||
        rect.height < 2 ||
        rect.right <= 0 ||
        rect.left >= window.innerWidth ||
        rect.bottom <= 0 ||
        rect.top >= window.innerHeight
      ) {
        continue;
      }
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;

      // Skip intentional white paper wrapper for rendered PDFs, toggle thumbs, color pickers, and user avatars
      if (el.querySelector(':scope > canvas')) continue;
      if (
        el.classList.contains('mfx-toggle-thumb') ||
        el.classList.contains('fx-profile-avatar') ||
        el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'color'
      ) {
        continue;
      }

      const bg = parseColor(style.backgroundColor);
      if (bg && bg[3] > 0.85 && rect.width >= 40 && rect.height >= 24) {
        const l = lum(bg[0], bg[1], bg[2]);
        // Bright white / near-white surfaces should not appear in dark mode
        if (l > 0.65) {
          leakedLightSurfaces.push({
            tag: el.tagName,
            cls: el.className.toString().slice(0, 60),
            bg: style.backgroundColor,
            w: Math.round(rect.width),
            h: Math.round(rect.height),
          });
        }
      }

      // Check direct text readability on interactive/textual elements
      const hasDirectText = Array.from(el.childNodes).some(
        (n) => n.nodeType === Node.TEXT_NODE && (n.textContent || '').trim().length > 0
      );
      if (hasDirectText && !el.closest('.inactive-user') && !(el as HTMLButtonElement).disabled && !(el as HTMLInputElement).disabled) {
        const fg = parseColor(style.color);
        if (fg && fg[3] > 0.5) {
          const effBg = resolveBg(el);
          const l1 = lum(fg[0], fg[1], fg[2]);
          const l2 = lum(effBg[0], effBg[1], effBg[2]);
          const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          if (ratio < 3.0) {
            lowContrastTexts.push({
              tag: el.tagName,
              text: (el.textContent || '').trim().slice(0, 40),
              fg: style.color,
              bg: `rgb(${effBg.join(', ')})`,
              ratio: Number(ratio.toFixed(2)),
            });
          }
        }
      }
    }

    return {
      theme: document.documentElement.dataset.theme,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      leakedLightSurfaces: leakedLightSurfaces.slice(0, 10),
      lowContrastTexts: lowContrastTexts.slice(0, 10),
    };
  });

  expect(report.theme, `${screenName}: theme should be dark`).toBe('dark');
  const bodyRgb = parseRgb(report.bodyBg);
  expect(bodyRgb, `${screenName}: body bg parseable`).not.toBeNull();
  expect(relLuminance([bodyRgb![0], bodyRgb![1], bodyRgb![2]]), `${screenName}: dark body bg`).toBeLessThan(0.1);
  expect(report.leakedLightSurfaces, `${screenName}: leaked light surfaces`).toEqual([]);
  expect(report.lowContrastTexts, `${screenName}: low contrast text`).toEqual([]);
}

test('user dropdown dark mode toggle persists and cleanly rethemes all screens, drawers, and modals', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await loginAsAdmin(page);

  // Default is light mode
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');

  // Open user dropdown and toggle Dark Mode on
  await page.getByLabel('Open user menu').click();
  const darkToggle = page.getByTestId('menu-dark-mode-toggle');
  await expect(darkToggle).toBeVisible();
  await expect(darkToggle).toHaveAttribute('aria-checked', 'false');
  await darkToggle.click();
  await expect(darkToggle).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  expect(await page.evaluate(() => localStorage.getItem('alpha_theme'))).toBe('dark');

  // Close dropdown
  await page.mouse.click(200, 200);

  // 1. Staff Targets
  await assertDarkModeSurfaceIntegrity(page, 'TargetGraphsPage');

  // 2. EOD Data Entry + Edit Drawer
  await page.getByTestId('nav-eodDataEntryButton').click();
  await expect(page.getByText('End of Day Values:')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'EodDataEntryPage');
  await page.locator('tbody tr').first().dblclick();
  await expect(page.getByText(/Modify EOD Values for/)).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'EodDataEntryDrawer');
  await page.getByLabel('Close').click();

  // 3. Account Payments + Drawer
  await page.getByTestId('nav-accountPaymentsButton').click();
  await expect(page.getByText('Payments List:')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'AccountPaymentsPage');
  await page.getByLabel('Add new account payment').click();
  await expect(page.getByText('Add new account payment')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'AccountPaymentsDrawer');
  await page.getByLabel('Close').click();

  // 4. Staff Roster + Export Dialog + Shift Drawer + Leave Management
  await page.getByTestId('nav-rosterButton').click();
  await expect(page.getByText('NOW SHOWING THE WEEK OF:')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'RosterPage');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Excel Export' })).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'RosterExportDialog');
  await page.getByLabel('Close dialog').click();

  await page.getByRole('button', { name: 'Manage Staff Leave' }).click();
  await expect(page.getByText('Leave Requests this month')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'LeaveManagementPage');

  // 5. Manage Employees + User Drawer + Security Drawer
  await page.getByTestId('nav-accountsButton').click();
  await expect(page.getByText('Current Users')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'ManageEmployeesPage');
  await page.locator('tbody tr').first().dblclick();
  await expect(page.getByText('Edit user')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'EditUserDrawer');
  await page.getByLabel('Close').click();

  // 6. Invoice Tracking + Credits + AI Scan Modal (Stages 1, 2, 3)
  await page.getByTestId('nav-invoiceTrackingButton').click();
  await expect(page.getByText('Current Invoices')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'InvoiceTrackingPage');
  await page.getByRole('button', { name: /AI scan/ }).click();
  await expect(page.getByText('Document review queue')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'AiInvoiceScanQueue');
  await page.getByRole('button', { name: 'Review all invoices' }).click();
  await expect(page.getByText('Reconciliation results')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'AiInvoiceScanResults');
  await page.getByRole('button', { name: 'Review', exact: true }).first().click();
  await expect(page.getByText('Document details')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'AiInvoiceScanReview');
  await page.locator('.fx-dialog-close-btn').click();

  // 7. BAS Checker
  await page.getByTestId('nav-basCheckerButton').click();
  await expect(page.getByText('Medicare Income as appears in Z software')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'BasCheckerPage');

  // 8. Budget & Expenses
  await page.getByTestId('nav-budgetExpensesButton').click();
  await expect(page.getByText('Daily expenses Calculator')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'BudgetExpensesPage');

  // 9. Monthly Summary
  await page.getByTestId('nav-monthlySummaryButton').click();
  await expect(page.getByText('One-line export')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'MonthlySummaryPage');

  // 10. Settings + Folder Picker
  await page.getByTestId('nav-settingsButton').click();
  await expect(page.getByText('Google Drive document scanning')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'SettingsPage');
  await page.getByRole('button', { name: 'Configure folders' }).click();
  await expect(page.getByText('Google Drive watched folders')).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'FolderPickerDialog');
  await page.getByRole('button', { name: 'Cancel' }).click();

  // 11. Logout & reload verifies Dark Mode persists onto LoginPage
  await page.getByLabel('Open user menu').click();
  await page.getByRole('button', { name: 'Logout' }).click();
  await expect(page.getByRole('heading', { name: /Welcome to Alpha/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: /Welcome to Alpha/ })).toBeVisible();
  await assertDarkModeSurfaceIntegrity(page, 'LoginPageAfterReload');

  // 12. Log back in and toggle back to Light Mode
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByText('Google Drive document scanning')).toBeVisible();

  await page.getByLabel('Open user menu').click();
  await expect(page.getByTestId('menu-dark-mode-toggle')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('menu-dark-mode-toggle').click();
  await expect(page.getByTestId('menu-dark-mode-toggle')).toHaveAttribute('aria-checked', 'false');
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('mobile dark mode maintains readable cards, ledgers, and popovers', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginAsAdmin(page);

  await page.getByLabel('Open user menu').click();
  await page.getByTestId('menu-dark-mode-toggle').click();
  await page.mouse.click(20, 200);

  await assertDarkModeSurfaceIntegrity(page, 'MobileTargets');

  for (const [navId, marker] of [
    ['nav-eodDataEntryButton', 'End of Day Values:'],
    ['nav-accountPaymentsButton', 'Payments List:'],
    ['nav-rosterButton', 'NOW SHOWING THE WEEK OF:'],
    ['nav-invoiceTrackingButton', 'Current Invoices'],
    ['nav-basCheckerButton', 'Income Check'],
    ['nav-budgetExpensesButton', 'Daily expenses Calculator'],
    ['nav-monthlySummaryButton', 'Duration of day (0-1)'],
  ] as const) {
    await page.getByLabel('Open navigation menu').click();
    await page.getByTestId(navId).click();
    await expect(page.getByText(marker)).toBeVisible();
    await page.waitForTimeout(220);
    await assertDarkModeSurfaceIntegrity(page, `Mobile:${navId}`);
  }
});
