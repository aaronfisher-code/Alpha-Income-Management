import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, '..');
const fxBaselineDir = path.join(webRoot, 'visual-baseline', 'javafx');
const webShotDir = path.join(webRoot, 'visual-baseline', 'web');
const diffDir = path.join(webRoot, 'visual-baseline', 'diff');

fs.mkdirSync(webShotDir, { recursive: true });
fs.mkdirSync(diffDir, { recursive: true });

interface DiffEntry {
  name: string;
  diffRatio: number;
  width: number;
  height: number;
}

const diffReport: DiffEntry[] = [];

async function captureAndDiff(page: Page, filename: string) {
  const webPath = path.join(webShotDir, filename);
  await page.screenshot({ path: webPath, fullPage: false });

  const fxPath = path.join(fxBaselineDir, filename);
  if (!fs.existsSync(fxPath)) return;

  const imgFx = PNG.sync.read(fs.readFileSync(fxPath));
  const imgWeb = PNG.sync.read(fs.readFileSync(webPath));
  if (imgFx.width !== imgWeb.width || imgFx.height !== imgWeb.height) return;

  const diff = new PNG({ width: imgFx.width, height: imgFx.height });
  const mismatched = pixelmatch(imgFx.data, imgWeb.data, diff.data, imgFx.width, imgFx.height, {
    threshold: 0.2,
  });
  fs.writeFileSync(path.join(diffDir, filename), PNG.sync.write(diff));
  const diffRatio = mismatched / (imgFx.width * imgFx.height);
  diffReport.push({ name: filename, diffRatio, width: imgFx.width, height: imgFx.height });
}

async function loginAsAdmin(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Welcome to Alpha/ })).toBeVisible();
  await captureAndDiff(page, '01-login.png');

  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Sign in' }).click();

  // Multi-store ChoiceDialog appears for admin (2 stores)
  await expect(page.getByRole('heading', { name: 'Select Store' })).toBeVisible();
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByText('Number of Scripts')).toBeVisible();
}

test('full end-to-end workflow and JavaFX visual parity capture across all screens', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  // 1. Login + Multi-store select + Staff Targets
  await loginAsAdmin(page);
  await page.waitForTimeout(300);
  await captureAndDiff(page, '02-target-graphs.png');

  // Test MTD tab & chart/table swap button
  await page.getByRole('button', { name: 'MTD' }).click();
  await page.getByLabel('Toggle table view for Number of Scripts').click();
  await expect(page.getByRole('columnheader', { name: /Target 1/ })).toBeVisible();
  await page.getByLabel('Toggle table view for Number of Scripts').click();
  await page.getByRole('button', { name: 'WTD' }).click();

  // Expanded sidebar screenshot
  await page.locator('.fx-sidebar').hover();
  await page.waitForTimeout(250);
  await captureAndDiff(page, '03-sidebar-expanded.png');
  await page.mouse.move(700, 400);
  await page.waitForTimeout(250);

  // 2. EOD Data Entry + Slide-over Drawer
  await page.getByTestId('nav-eodDataEntryButton').click();
  await expect(page.getByText('End of Day Values:')).toBeVisible();
  await page.waitForTimeout(250);
  await captureAndDiff(page, '04-eod-data-entry.png');

  await page.locator('tbody tr').first().dblclick();
  await expect(page.getByText(/Modify EOD Values for/)).toBeVisible();
  await page.waitForTimeout(250);
  await captureAndDiff(page, '05-eod-drawer.png');
  await page.getByLabel('Cash').fill('750.00');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/Modify EOD Values for/)).toBeHidden();

  // 3. Account Payments + Add Drawer + Create & Verify
  await page.getByTestId('nav-accountPaymentsButton').click();
  await expect(page.getByText('Payments List:')).toBeVisible();
  await page.waitForTimeout(250);
  await captureAndDiff(page, '06-account-payments.png');

  await page.getByLabel('Add new account payment').click();
  await expect(page.getByText('Add new account payment')).toBeVisible();
  await page.waitForTimeout(260);
  await captureAndDiff(page, '07-account-payments-drawer.png');
  await page.getByLabel('Close').click();

  // 4. Staff Roster + ShiftCards + ExportTool + Leave Management
  await page.getByTestId('nav-rosterButton').click();
  await expect(page.getByText('NOW SHOWING THE WEEK OF:')).toBeVisible();
  await page.waitForTimeout(250);
  await captureAndDiff(page, '08-roster.png');

  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Excel Export' })).toBeVisible();
  await page.getByRole('button', { name: 'PDF Export' }).click();
  await expect(page.getByRole('button', { name: 'Save as PDF' })).toBeVisible();
  await page.getByLabel('Close dialog').click();

  await page.getByRole('button', { name: 'Manage Staff Leave' }).click();
  await expect(page.getByText('Leave Requests this month')).toBeVisible();
  await page.waitForTimeout(200);
  await captureAndDiff(page, '09-leave-management.png');

  // 5. Manage Employees + CompatibleFilterView + Nested Permissions Drawer
  await page.getByTestId('nav-accountsButton').click();
  await expect(page.getByText('Current Users')).toBeVisible();
  await page.waitForTimeout(200);
  await captureAndDiff(page, '10-manage-employees.png');

  await page.getByLabel('Search Current Users').fill('Sarah');
  await expect(page.getByText('Clear Filter')).toBeVisible();
  await page.getByText('Clear Filter').click();
  await page.locator('tbody tr').first().dblclick();
  await expect(page.getByText('Edit user')).toBeVisible();
  await page.getByRole('button', { name: /Modify Staff Permissions/ }).click();
  await expect(page.getByText('Edit permissions')).toBeVisible();
  await page.getByLabel('Back to user').click();
  await page.getByLabel('Close').click();

  // 6. Invoice Tracking + Credits Tab + AI Scan 3-Stage Modal with PDF Preview
  await page.getByTestId('nav-invoiceTrackingButton').click();
  await expect(page.getByText('Current Invoices')).toBeVisible();
  await page.waitForTimeout(200);
  await captureAndDiff(page, '11-invoice-tracking.png');

  await page.getByRole('button', { name: 'CREDITS' }).click();
  await expect(page.getByText('Current Credits')).toBeVisible();
  await page.getByRole('button', { name: 'INVOICES' }).click();

  await page.getByRole('button', { name: /AI scan/ }).click();
  await expect(page.getByText('Document review queue')).toBeVisible();
  await page.waitForTimeout(300);
  await captureAndDiff(page, '12-ai-invoice-scan.png');

  // Open invoice batch review -> single-row PDF evidence review -> Accept
  await page.getByRole('button', { name: 'Review all invoices' }).click();
  await expect(page.getByText('Reconciliation results')).toBeVisible();
  await page.getByRole('button', { name: 'Review', exact: true }).first().click();
  await expect(page.getByText('Document details')).toBeVisible();
  await expect(page.locator('canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await page.getByLabel('Close dialog').click();

  // 7. BAS Checker + Yellow Adjustment Propagation
  await page.getByTestId('nav-basCheckerButton').click();
  await expect(page.getByText('Medicare Income as appears in Z software')).toBeVisible();
  await page.waitForTimeout(200);
  await captureAndDiff(page, '13-bas-checker.png');
  await page.getByLabel('BAS Daily Script Totals').fill('50000');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/Last saved at/)).toBeVisible();

  // 8. Budget & Expenses
  await page.getByTestId('nav-budgetExpensesButton').click();
  await expect(page.getByText('Daily expenses Calculator')).toBeVisible();
  await page.waitForTimeout(200);
  await captureAndDiff(page, '14-budget-expenses.png');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/Last saved at/)).toBeVisible();

  // 9. Monthly Summary
  await page.getByTestId('nav-monthlySummaryButton').click();
  await expect(page.getByText('One-line export')).toBeVisible();
  await page.waitForTimeout(200);
  await captureAndDiff(page, '15-monthly-summary.png');

  // 10. Settings + Test Z connection + Folder Picker Dialog
  await page.getByTestId('nav-settingsButton').click();
  await expect(page.getByText('Google Drive document scanning')).toBeVisible();
  await page.waitForTimeout(200);
  await captureAndDiff(page, '16-settings.png');
  await page.getByRole('button', { name: 'Test Z connection' }).click();
  await expect(page.getByText(/Connected to Z-Office SQL Server/)).toBeVisible();
  await page.getByRole('button', { name: 'Configure folders' }).click();
  await expect(page.getByText('Google Drive watched folders')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();

  // Write pixelmatch visual diff summary JSON
  fs.writeFileSync(
    path.join(diffDir, 'report.json'),
    JSON.stringify(diffReport, null, 2)
  );

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('responsive mobile viewport supports navigation and login from any device', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'OK' }).click();

  await expect(page.getByLabel('Open navigation menu')).toBeVisible();
  await page.getByLabel('Open navigation menu').click();
  await page.getByTestId('nav-eodDataEntryButton').click();
  await expect(page.getByText('End of Day Values:')).toBeVisible();
});

test('enforces BFF 401 auth gating, password redaction, logout, and non-admin permission UI', async ({ page, request }) => {
  // Unauthenticated /api/stores must return 401
  const unauthRes = await request.get('/api/stores');
  expect(unauthRes.status()).toBe(401);

  // Pre-auth username lookup must never leak password hash
  const lookupRes = await request.get('/api/users/by-username/admin');
  expect(lookupRes.status()).toBe(200);
  const lookupBody = await lookupRes.json();
  expect(lookupBody.password).toBe('[REDACTED]');

  // Sign in as restricted non-admin user (sarah: EOD - View, Roster - View, Roster - Edit own shifts)
  await page.goto('/');
  await page.getByLabel('Username').fill('sarah');
  await page.getByLabel('Password').fill('password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Number of Scripts')).toBeVisible();

  // Settings hidden without Document AI - Configure; restricted pages disabled
  await expect(page.getByTestId('nav-settingsButton')).toHaveCount(0);
  await expect(page.getByTestId('nav-eodDataEntryButton')).toBeEnabled();
  await expect(page.getByTestId('nav-basCheckerButton')).toBeDisabled();

  // Logout invalidates session cookie
  await page.getByLabel('Open user menu').click();
  await page.getByRole('button', { name: 'Logout' }).click();
  await expect(page.getByRole('heading', { name: /Welcome to Alpha/ })).toBeVisible();

  const afterLogout = await page.request.get('/api/stores');
  expect(afterLogout.status()).toBe(401);
});

test('tables match desktop left-alignment and single fill-column width rules on ultrawide viewports', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.goto('/');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByText('Number of Scripts')).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(webShotDir, 'wide-02-target-graphs.png'), fullPage: false });

  // 0. Targets page: 2x2 graph tiles + 2x1 gauge tiles fill viewport height with aligned rows and full-width charts
  const targetMetrics = await page.evaluate(() => {
    const tiles = Array.from(document.querySelectorAll('.fx-tile')).map((el) => {
      const r = el.getBoundingClientRect();
      const svgs = Array.from(el.querySelectorAll('svg'));
      const maxSvgWidth = svgs.reduce((m, s) => Math.max(m, Math.round(s.getBoundingClientRect().width)), 0);
      return {
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        width: Math.round(r.width),
        height: Math.round(r.height),
        svgWidth: maxSvgWidth,
      };
    });
    return { viewportH: window.innerHeight, tiles };
  });
  expect(targetMetrics.tiles.length).toBe(6);
  const [g1, g2, g3, g4, m1, m2] = targetMetrics.tiles;
  // Row 1 alignment across left/middle graphs and right gauge
  expect(Math.abs(g1!.top - g2!.top)).toBeLessThanOrEqual(2);
  expect(Math.abs(g1!.top - m1!.top)).toBeLessThanOrEqual(2);
  expect(Math.abs(g1!.bottom - m1!.bottom)).toBeLessThanOrEqual(2);
  // Row 2 alignment across left/middle graphs and right gauge
  expect(Math.abs(g3!.top - g4!.top)).toBeLessThanOrEqual(2);
  expect(Math.abs(g3!.top - m2!.top)).toBeLessThanOrEqual(2);
  expect(Math.abs(g3!.bottom - m2!.bottom)).toBeLessThanOrEqual(2);
  // Fills the viewport height without giant empty space underneath
  expect(targetMetrics.viewportH - g3!.bottom).toBeLessThanOrEqual(40);
  // Graph SVGs fill their tiles horizontally instead of staying narrow in the middle
  expect(g1!.svgWidth / g1!.width).toBeGreaterThan(0.9);
  expect(g2!.svgWidth / g2!.width).toBeGreaterThan(0.9);

  // 1. EOD Data Entry: body cells left-aligned, non-fill columns compact, NOTES absorbs remaining width
  await page.getByTestId('nav-eodDataEntryButton').click();
  await expect(page.getByText('End of Day Values:')).toBeVisible();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(webShotDir, 'wide-04-eod-data-entry.png'), fullPage: false });

  const eodMetrics = await page.evaluate(() => {
    const table = document.querySelector('table.fx-table')!;
    const card = table.closest('.fx-card')!;
    const ths = Array.from(table.querySelectorAll('thead th')).map((th) => ({
      text: th.textContent?.trim().replace(/\s+/g, ' ') ?? '',
      width: Math.round(th.getBoundingClientRect().width),
      isFill: th.classList.contains('fx-col-fill'),
    }));
    const firstRowAligns = Array.from(table.querySelectorAll('tbody tr:first-child td')).map(
      (td) => getComputedStyle(td).textAlign
    );
    const openRows = Array.from(table.querySelectorAll('tbody tr:not(.closed-day)'));
    const rowBgs = openRows.slice(0, 4).map((tr) => getComputedStyle(tr).backgroundColor);
    const closedRow = table.querySelector('tbody tr.closed-day');
    const closedBg = closedRow ? getComputedStyle(closedRow).backgroundColor : null;
    return {
      tableWidth: Math.round(table.getBoundingClientRect().width),
      cardWidth: Math.round(card.getBoundingClientRect().width),
      ths,
      firstRowAligns,
      rowBgs,
      closedBg,
    };
  });

  expect(eodMetrics.firstRowAligns.every((a) => a === 'left' || a === 'start')).toBe(true);
  expect(Math.abs(eodMetrics.cardWidth - eodMetrics.tableWidth)).toBeLessThanOrEqual(2); // Full card width
  expect(eodMetrics.rowBgs).toContain('rgb(255, 255, 255)');
  expect(eodMetrics.rowBgs).toContain('rgb(249, 249, 249)'); // Exact JavaFX Modena alternating row color
  expect(eodMetrics.closedBg).toBe('rgb(211, 211, 211)'); // Closed-day override preserved
  const eodDate = eodMetrics.ths.find((c) => c.text === 'DATE')!;
  const eodCash = eodMetrics.ths.find((c) => c.text === 'CASH')!;
  const eodNotes = eodMetrics.ths.find((c) => c.text === 'NOTES')!;
  expect(eodNotes.isFill).toBe(true);
  expect(eodDate.width).toBeLessThan(130);
  expect(eodCash.width).toBeLessThan(120);
  expect(eodNotes.width).toBeGreaterThan(1000);

  // 2. Account Payments: DESCRIPTION absorbs remaining width
  await page.getByTestId('nav-accountPaymentsButton').click();
  await expect(page.getByText('Payments List:')).toBeVisible();
  await page.waitForTimeout(200);
  const payMetrics = await page.evaluate(() => {
    const tables = Array.from(document.querySelectorAll('table.fx-table'));
    const totalsTable = tables[0]!;
    const paymentsTable = tables[1]!;
    const ths = Array.from(paymentsTable.querySelectorAll('thead th')).map((th) => ({
      text: th.textContent?.trim().replace(/\s+/g, ' ') ?? '',
      width: Math.round(th.getBoundingClientRect().width),
      isFill: th.classList.contains('fx-col-fill'),
    }));
    const firstRowAligns = Array.from(paymentsTable.querySelectorAll('tbody tr:first-child td')).map(
      (td) => getComputedStyle(td).textAlign
    );
    return {
      ths,
      firstRowAligns,
      totalsWidthDiff: Math.abs(
        Math.round(totalsTable.closest('.fx-card')!.getBoundingClientRect().width) -
          Math.round(totalsTable.getBoundingClientRect().width)
      ),
      paymentsWidthDiff: Math.abs(
        Math.round(paymentsTable.closest('.fx-card')!.getBoundingClientRect().width) -
          Math.round(paymentsTable.getBoundingClientRect().width)
      ),
    };
  });
  expect(payMetrics.firstRowAligns.every((a) => a === 'left' || a === 'start')).toBe(true);
  expect(payMetrics.totalsWidthDiff).toBeLessThanOrEqual(2);
  expect(payMetrics.paymentsWidthDiff).toBeLessThanOrEqual(2);
  const payDesc = payMetrics.ths.find((c) => c.text === 'DESCRIPTION')!;
  const payAmount = payMetrics.ths.find((c) => c.text === 'UNIT AMOUNT')!;
  expect(payDesc.isFill).toBe(true);
  expect(payAmount.width).toBeLessThan(150);
  expect(payDesc.width).toBeGreaterThan(1200);

  // 3. Invoice Tracking: NOTES absorbs remaining width
  await page.getByTestId('nav-invoiceTrackingButton').click();
  await expect(page.getByText('Current Invoices')).toBeVisible();
  await page.waitForTimeout(200);
  const invMetrics = await page.evaluate(() => {
    const table = document.querySelector('table.fx-table')!;
    const ths = Array.from(table.querySelectorAll('thead th')).map((th) => ({
      text: th.textContent?.trim().replace(/\s+/g, ' ') ?? '',
      width: Math.round(th.getBoundingClientRect().width),
      isFill: th.classList.contains('fx-col-fill'),
    }));
    return { ths };
  });
  const invNotes = invMetrics.ths.find((c) => c.text === 'NOTES')!;
  const invDate = invMetrics.ths.find((c) => c.text === 'INVOICE DATE')!;
  expect(invNotes.isFill).toBe(true);
  expect(invDate.width).toBeLessThan(150);
  expect(invNotes.width).toBeGreaterThan(1000);

  // 4. Monthly Summary: header and sticky Totals/Daily Avg footer share exact column widths with no whitespace gap above Totals
  await page.getByTestId('nav-monthlySummaryButton').click();
  await expect(page.getByText('One-line export')).toBeVisible();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(webShotDir, 'wide-15-monthly-summary.png'), fullPage: false });
  const monthlyMetrics = await page.evaluate(() => {
    const table = document.querySelector('table.fx-table')!;
    const topCols = Array.from(table.querySelectorAll('thead th')).map((el) =>
      Math.round(el.getBoundingClientRect().width)
    );
    const bottomCols = Array.from(table.querySelectorAll('tfoot tr:first-child td')).map((el) =>
      Math.round(el.getBoundingClientRect().width)
    );
    const lastBodyRow = table.querySelector('tbody tr:last-child')!.getBoundingClientRect();
    const firstFooterRow = table.querySelector('tfoot tr:first-child')!.getBoundingClientRect();
    const bodyAligns = Array.from(table.querySelectorAll('tbody tr:first-child td')).map(
      (td) => getComputedStyle(td).textAlign
    );
    const footAligns = Array.from(table.querySelectorAll('tfoot tr:first-child td')).map(
      (td) => getComputedStyle(td).textAlign
    );
    return {
      topCols,
      bottomCols,
      gapToTotals: Math.round(firstFooterRow.top - lastBodyRow.bottom),
      bodyAligns,
      footAligns,
    };
  });
  expect(monthlyMetrics.topCols.length).toBe(monthlyMetrics.bottomCols.length);
  expect(monthlyMetrics.bodyAligns.every((a) => a === 'center')).toBe(true);
  expect(monthlyMetrics.footAligns.every((a) => a === 'center')).toBe(true);
  expect(monthlyMetrics.topCols[0]).toBeLessThanOrEqual(115); // Date column stays fixed at ~100px
  expect(monthlyMetrics.topCols[monthlyMetrics.topCols.length - 1]).toBeGreaterThan(400); // RUNNING TILL BALANCE fills remaining
  expect(monthlyMetrics.gapToTotals).toBeLessThanOrEqual(4); // Totals sits directly beneath row 31 with zero whitespace void
  for (let i = 0; i < monthlyMetrics.topCols.length; i++) {
    expect(Math.abs(monthlyMetrics.topCols[i]! - monthlyMetrics.bottomCols[i]!)).toBeLessThanOrEqual(1);
  }

  // 5. Roster shift drawer inputs & popovers stay strictly within drawer bounds and calendar has no extra bottom space
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId('nav-rosterButton').click();
  await expect(page.getByText('NOW SHOWING THE WEEK OF:')).toBeVisible();
  await page.getByLabel('Add new shift').click();
  await expect(page.getByText('Add a new Shift')).toBeVisible();
  await page.waitForTimeout(200);

  const drawerBounds = await page.evaluate(() => {
    const drawer = document.querySelector('.fx-drawer')!.getBoundingClientRect();
    const wraps = Array.from(document.querySelectorAll('.fx-drawer .mfx-input-wrap')).map((el) => {
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right) };
    });
    return { drawerLeft: Math.round(drawer.left), drawerRight: Math.round(drawer.right), wraps };
  });
  for (const w of drawerBounds.wraps) {
    expect(w.left).toBeGreaterThanOrEqual(drawerBounds.drawerLeft);
    expect(w.right).toBeLessThanOrEqual(drawerBounds.drawerRight - 14);
  }

  // Open End Time popover and confirm it stays inside drawer + viewport
  await page.getByLabel('Open time picker for End Time').click();
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(webShotDir, 'drawer-roster-time.png'), fullPage: false });
  const timePop = await page.locator('.fx-time-picker').boundingBox();
  expect(timePop).not.toBeNull();
  expect(timePop!.x + timePop!.width).toBeLessThanOrEqual(drawerBounds.drawerRight);

  // Open Shift Date calendar popover and confirm tight bottom fit (no extra empty row space)
  await page.getByLabel('Open calendar for Shift Date').click();
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(webShotDir, 'drawer-roster-calendar.png'), fullPage: false });
  const calMetrics = await page.evaluate(() => {
    const pop = document.querySelector('.fx-cal-popover')!.getBoundingClientRect();
    const days = Array.from(document.querySelectorAll('.fx-cal-popover .fx-cal-day'));
    const lastDay = days[days.length - 1]!.getBoundingClientRect();
    return {
      popBottom: Math.round(pop.bottom),
      lastDayBottom: Math.round(lastDay.bottom),
      popRight: Math.round(pop.right),
      viewportW: window.innerWidth,
    };
  });
  expect(calMetrics.popRight).toBeLessThanOrEqual(calMetrics.viewportW);
  expect(calMetrics.popBottom - calMetrics.lastDayBottom).toBeLessThanOrEqual(18);

  // 6. Document review queue ACTION column accommodates all buttons on one single row without wrapping
  await page.getByLabel('Close').click();
  await page.getByTestId('nav-invoiceTrackingButton').click();
  await expect(page.getByText('Current Invoices')).toBeVisible();
  await page.getByRole('button', { name: /AI scan/i }).click();
  await expect(page.getByText('Document review queue')).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(webShotDir, 'modal-ai-queue.png'), fullPage: false });

  const queueActionMetrics = await page.evaluate(() => {
    const dialog = document.querySelector('.fx-dialog-box')!;
    const ths = Array.from(dialog.querySelectorAll('table.fx-table thead th'));
    const actionTh = ths[ths.length - 1]!;
    const firstActionTd = dialog.querySelector('table.fx-table tbody tr:first-child td:last-child');
    const btns = firstActionTd ? Array.from(firstActionTd.querySelectorAll('button')) : [];
    const btnTops = btns.map((b) => Math.round(b.getBoundingClientRect().top));
    return {
      actionColWidth: Math.round(actionTh.getBoundingClientRect().width),
      btnCount: btns.length,
      btnTopSpread: btnTops.length > 0 ? Math.max(...btnTops) - Math.min(...btnTops) : 0,
    };
  });
  expect(queueActionMetrics.actionColWidth).toBeGreaterThanOrEqual(220);
  expect(queueActionMetrics.btnCount).toBeGreaterThanOrEqual(3);
  expect(queueActionMetrics.btnTopSpread).toBeLessThanOrEqual(2);

  // 7. Credits tab double-click opens editable Alpha credit drawer and read-only Z-Office credit drawer cleanly
  await page.locator('.fx-dialog-close-btn').click();
  await page.getByRole('button', { name: 'CREDITS', exact: true }).click();
  await expect(page.getByText('Current Credits')).toBeVisible();
  await page.locator('table.fx-table tbody tr', { hasText: 'CR-11902' }).dblclick();
  await expect(page.getByRole('heading', { name: 'Edit Credit Note' })).toBeVisible();
  await expect(page.locator('.fx-drawer button', { hasText: 'Save' })).toBeEnabled();
  await page.getByLabel('Close').click();

  await page.locator('table.fx-table tbody tr', { hasText: 'ZCR-5519' }).dblclick();
  await expect(page.getByRole('heading', { name: 'Z-Office Credit (Read-Only)' })).toBeVisible();
  await expect(page.getByText(/synced from Z-Office/i)).toBeVisible();
  await page.getByLabel('Close').click();
});
