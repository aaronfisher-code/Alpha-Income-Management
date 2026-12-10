import { test, expect, type Page } from '@playwright/test';

async function loginAsAdmin(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Welcome to Alpha/ })).toBeVisible();

  // Sign-in form and button must fit strictly inside the viewport with zero horizontal overflow
  const loginBounds = await page.evaluate(() => {
    const btn = document.querySelector('button[type="submit"]')!.getBoundingClientRect();
    return {
      docScrollW: document.documentElement.scrollWidth,
      vw: window.innerWidth,
      btnLeft: Math.round(btn.left),
      btnRight: Math.round(btn.right),
    };
  });
  expect(loginBounds.docScrollW).toBeLessThanOrEqual(loginBounds.vw);
  expect(loginBounds.btnLeft).toBeGreaterThanOrEqual(0);
  expect(loginBounds.btnRight).toBeLessThanOrEqual(loginBounds.vw);

  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('heading', { name: 'Select Store' })).toBeVisible();
  const dialogBox = await page.locator('.fx-dialog-box').boundingBox();
  expect(dialogBox).not.toBeNull();
  expect(dialogBox!.x + dialogBox!.width).toBeLessThanOrEqual(page.viewportSize()!.width);

  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByText('Number of Scripts')).toBeVisible();
}

async function openMobileNavAndGo(page: Page, navTestId: string) {
  const menuBtn = page.getByLabel('Open navigation menu');
  await expect(menuBtn).toBeVisible();
  await menuBtn.click();
  await page.getByTestId(navTestId).click();
}

test('mobile viewport (390x844) delivers readable layouts, touch editing, and zero clipped controls across all screens', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  // 1. Login + Staff Targets
  await loginAsAdmin(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // Escape closes mobile navigation drawer
  await page.getByLabel('Open navigation menu').click();
  await expect(page.locator('.fx-sidebar.mobile-open')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.fx-sidebar.mobile-open')).toHaveCount(0);

  // 2. EOD Data Entry: compact ledger aligns Till & Running columns consistently and drawer buttons keep full height
  await openMobileNavAndGo(page, 'nav-eodDataEntryButton');
  await expect(page.getByText('End of Day Values:')).toBeVisible();
  const firstEodRow = page.locator('.fx-eod-mobile-row').first();
  await expect(firstEodRow).toContainText('01/12/2026');
  await expect(firstEodRow).toContainText('$4,174.20');
  await expect(firstEodRow).not.toContainText('Running Balance');

  const eodCols = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('.fx-eod-mobile-row')).slice(0, 18);
    return rows.map((row) => {
      const till = row.querySelector('[data-eod-col="till"]')!.getBoundingClientRect();
      const run = row.querySelector('[data-eod-col="running"]')!.getBoundingClientRect();
      return {
        tillRight: Math.round(till.right),
        runLeft: Math.round(run.left),
        runRight: Math.round(run.right),
      };
    });
  });
  for (const c of eodCols) {
    expect(c.tillRight).toBeLessThan(c.runLeft);
    expect(Math.abs(c.tillRight - eodCols[0]!.tillRight)).toBeLessThanOrEqual(2);
    expect(Math.abs(c.runRight - eodCols[0]!.runRight)).toBeLessThanOrEqual(2);
  }
  const eodAlign = await page.evaluate(() => {
    const first = document.querySelector('.fx-eod-mobile-row')!;
    const takings = Array.from(first.querySelectorAll('.fx-eod-taking-cell')).map((el) => getComputedStyle(el).textAlign);
    const balances = Array.from(first.querySelectorAll('.fx-eod-balance-cell')).map((el) => getComputedStyle(el).textAlign);
    return { takings, balances };
  });
  expect(eodAlign.takings).toEqual(['left', 'left', 'left']);
  expect(eodAlign.balances).toEqual(['right', 'right']);

  await firstEodRow.click();
  await expect(page.getByText(/Modify EOD Values for/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Refresh till data from Z/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import EOD files' })).toHaveCount(0);
  const drawerMetrics = await page.evaluate(() => {
    const drawer = document.querySelector('.fx-drawer')!.getBoundingClientRect();
    const btns = Array.from(document.querySelectorAll('.fx-drawer-body .mfx-btn')).map((b) => ({
      text: b.textContent?.trim() || '',
      height: Math.round(b.getBoundingClientRect().height),
    }));
    return { drawerWidth: Math.round(drawer.width), btns };
  });
  expect(drawerMetrics.drawerWidth).toBe(390);
  expect(drawerMetrics.btns.length).toBeGreaterThanOrEqual(1);
  for (const b of drawerMetrics.btns) {
    expect(b.height).toBeGreaterThanOrEqual(40);
  }
  await page.getByLabel('Close').click();

  // 3. Account Payments: compact Totals + compact ledger rows with single-tap editing and concealed mobile export menu
  await openMobileNavAndGo(page, 'nav-accountPaymentsButton');
  await expect(page.getByText('Payments List:')).toBeVisible();
  await expect(page.getByText('All Suppliers:')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator('.fx-xero-btn')).toHaveCount(0);
  const payMetrics = await page.evaluate(() => {
    const row = document.querySelector('.fx-pay-mobile-row')!.getBoundingClientRect();
    const bar = document.querySelector('.fx-filter-bar')!.getBoundingClientRect();
    const actionsBtn = document.querySelector('[data-testid="mobile-actions-btn"]')!.getBoundingClientRect();
    return {
      rowHeight: Math.round(row.height),
      barHeight: Math.round(bar.height),
      barRight: Math.round(bar.right),
      actionsRight: Math.round(actionsBtn.right),
    };
  });
  expect(payMetrics.rowHeight).toBeLessThan(100);
  expect(payMetrics.barHeight).toBeLessThan(90);
  expect(payMetrics.barRight - payMetrics.actionsRight).toBeLessThanOrEqual(16);
  // Tapping the mobile overflow button reveals Export in Xero Format
  await page.getByTestId('mobile-actions-btn').click();
  await expect(page.getByRole('menuitem', { name: 'Export in Xero Format' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem', { name: 'Export in Xero Format' })).toHaveCount(0);

  await page.locator('.fx-pay-mobile-row').first().click();
  await expect(page.getByText('Edit account payment')).toBeVisible();
  // Verify mobile date picker popover scales up to match full input width without clipping
  await page.getByLabel('Open calendar for Invoice Date').click();
  const calCheck = await page.evaluate(() => {
    const pop = document.querySelector('.fx-cal-popover')!.getBoundingClientRect();
    const input = document.querySelector('input[aria-label="Invoice Date"]')!.closest('.mfx-input-wrap')!.getBoundingClientRect();
    return {
      popW: Math.round(pop.width),
      inputW: Math.round(input.width),
      popRight: Math.round(pop.right),
      vw: window.innerWidth,
    };
  });
  expect(calCheck.popW).toBeGreaterThanOrEqual(calCheck.inputW - 2);
  expect(calCheck.popRight).toBeLessThanOrEqual(calCheck.vw);
  await page.getByLabel('Close').click();

  // Verify MonthYearSelector popover fills the filter bar width on mobile
  await page.getByLabel('Selected Month').click();
  const monthPopCheck = await page.evaluate(() => {
    const pop = document.querySelector('.fx-month-picker-popup')!.getBoundingClientRect();
    const bar = document.querySelector('.fx-filter-bar-left')!.getBoundingClientRect();
    return {
      popW: Math.round(pop.width),
      barW: Math.round(bar.width),
      popRight: Math.round(pop.right),
      vw: window.innerWidth,
    };
  });
  expect(monthPopCheck.popW).toBeGreaterThanOrEqual(monthPopCheck.barW - 2);
  expect(monthPopCheck.popRight).toBeLessThanOrEqual(monthPopCheck.vw);
  await page.getByLabel('Selected Month').click();

  // 4. Staff Roster: 7-day pill strip switches days without collision and single-tap edits shifts
  await openMobileNavAndGo(page, 'nav-rosterButton');
  await expect(page.getByText('NOW SHOWING THE WEEK OF:')).toBeVisible();
  const pills = page.locator('.fx-roster-day-pill');
  await expect(pills).toHaveCount(7);
  const pillBounds = await pills.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right) };
    })
  );
  for (let i = 0; i < pillBounds.length; i++) {
    expect(pillBounds[i]!.right).toBeLessThanOrEqual(390);
    if (i > 0) expect(pillBounds[i]!.left).toBeGreaterThanOrEqual(pillBounds[i - 1]!.right - 1);
  }
  // Tap Monday then Wednesday (index 2): shows compact note bar without wasting space on Edit Day until double-tap/long-press
  await pills.nth(0).click();
  await pills.nth(2).click();
  await expect(page.locator('.fx-roster-mobile-note-bar')).toContainText('Staff Training');
  await expect(page.getByRole('button', { name: 'Edit Day', exact: true })).toHaveCount(0);

  // Double-tapping / tapping the active day pill reveals the contextual Edit Day button
  await pills.nth(2).click();
  await expect(page.getByRole('button', { name: 'Edit Day', exact: true })).toBeVisible();
  await page.getByLabel('Dismiss edit day bar').click();
  await expect(page.getByRole('button', { name: 'Edit Day', exact: true })).toHaveCount(0);

  const shiftCardCheck = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.fx-roster-mobile-list > div'));
    return cards.map((c) => ({
      scrollH: c.scrollHeight,
      clientH: c.clientHeight,
      flexShrink: getComputedStyle(c).flexShrink,
    }));
  });
  expect(shiftCardCheck.length).toBeGreaterThanOrEqual(2);
  for (const c of shiftCardCheck) {
    expect(c.flexShrink).toBe('0');
    expect(c.scrollH).toBeLessThanOrEqual(c.clientH + 1);
  }

  // Mobile Roster arrows increment/decrement by 1 day and TODAY jumps to actual local today (not Monday)
  await page.getByLabel('Next day').click();
  await expect(pills.nth(3)).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Previous day').click();
  await expect(pills.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'TODAY', exact: true }).click();
  const expectedToday = await page.evaluate(() => {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mm}/${now.getFullYear()}`;
  });
  await expect(page.locator('.fx-roster-toolbar input[type="text"]')).toHaveValue(expectedToday);

  // 5. Leave Management: mobile card with single-tap editing
  await page.getByRole('button', { name: 'Manage Staff Leave' }).click();
  await expect(page.getByText('Leave Requests this month')).toBeVisible();
  await page.locator('.fx-mobile-card').first().click();
  await expect(page.getByText('Edit Leave Request')).toBeVisible();
  await page.getByLabel('Close').click();

  // 6. Manage Employees: Users & Stores mobile cards with single-tap editing + nested Security settings drawer
  await openMobileNavAndGo(page, 'nav-accountsButton');
  await expect(page.getByText('Current Users')).toBeVisible();
  await page.locator('.fx-mobile-card').first().click();
  await expect(page.getByText('Edit user')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Request Password Reset' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Security Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Security settings' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Request Password Reset' })).toBeVisible();
  await page.getByLabel('Back to user').click();
  await expect(page.getByRole('heading', { name: 'Security settings' })).toHaveCount(0);
  await expect(page.getByText('Edit user')).toBeVisible();
  await page.getByLabel('Close').click();
  await page.getByRole('button', { name: 'STORES', exact: true }).click();
  await page.locator('.fx-mobile-card').first().click();
  await expect(page.getByText('Edit store')).toBeVisible();
  await page.getByLabel('Close').click();

  // 7. Invoice Tracking: hides redundant Current Invoices/Credits titles on mobile, compact rows + docked action bar
  await openMobileNavAndGo(page, 'nav-invoiceTrackingButton');
  await expect(page.getByPlaceholder('Search invoices...')).toBeVisible();
  await expect(page.getByText('Current Invoices')).toHaveCount(0);
  await page.getByRole('button', { name: 'CREDITS', exact: true }).click();
  await expect(page.getByPlaceholder('Search credits...')).toBeVisible();
  await expect(page.getByText('Current Credits')).toHaveCount(0);
  await page.getByRole('button', { name: 'INVOICES', exact: true }).click();
  const invCheck = await page.evaluate(() => {
    const totalEl = Array.from(document.querySelectorAll('div')).find((d) =>
      d.textContent?.trim().startsWith('Invoice Total:')
    );
    const bar = document.querySelector('.fx-invoice-action-bar');
    const row = document.querySelector('.fx-inv-mobile-row');
    const actual = row?.querySelector('[data-inv-col="actual"]')?.getBoundingClientRect();
    const imported = row?.querySelector('[data-inv-col="imported"]');
    const variance = row?.querySelector('[data-inv-col="variance"]')?.getBoundingClientRect();
    if (!totalEl || !bar || !row || !actual || !variance) return null;
    return {
      totalBottom: Math.round(totalEl.getBoundingClientRect().bottom),
      barTop: Math.round(bar.getBoundingClientRect().top),
      barRight: Math.round(bar.getBoundingClientRect().right),
      rowHeight: Math.round(row.getBoundingClientRect().height),
      reconcileClose: Math.round(variance.top) - Math.round(actual.bottom) <= 12,
      hasImportedOnRow: Boolean(imported) || /\bImp\b/.test(row.textContent || ''),
    };
  });
  expect(invCheck).not.toBeNull();
  expect(invCheck!.totalBottom).toBeLessThanOrEqual(invCheck!.barTop + 2);
  expect(invCheck!.barRight).toBeLessThanOrEqual(390);
  expect(invCheck!.rowHeight).toBeLessThan(110);
  expect(invCheck!.reconcileClose).toBe(true);
  expect(invCheck!.hasImportedOnRow).toBe(false);

  await page.locator('.fx-inv-mobile-row').first().click();
  await expect(page.getByText('Edit Invoice')).toBeVisible();
  await expect(page.getByText('Expected Unit Amount')).toBeVisible();
  await page.getByLabel('Close').click();

  // AI Scan modal: edge-to-edge full screen, Review all invoices stays inside 390px, Stage 2 & Stage 3 work
  await page.getByRole('button', { name: /AI scan/i }).click();
  await expect(page.getByText('Document review queue')).toBeVisible();
  const reviewAllBox = await page.getByRole('button', { name: 'Review all invoices' }).boundingBox();
  expect(reviewAllBox).not.toBeNull();
  expect(reviewAllBox!.x + reviewAllBox!.width).toBeLessThanOrEqual(390);

  await page.getByRole('button', { name: 'Review all invoices' }).click();
  await expect(page.getByText('Reconciliation results')).toBeVisible();
  await page.getByRole('button', { name: 'Review', exact: true }).first().click();
  await expect(page.getByText('Document details')).toBeVisible();
  await expect(page.locator('canvas')).toBeVisible();
  await page.waitForTimeout(250);
  const aiStage3Metrics = await page.evaluate(() => {
    const canvas = document.querySelector('canvas')!.getBoundingClientRect();
    const acceptBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Accept'
    )!.getBoundingClientRect();
    return {
      canvasLeft: Math.round(canvas.left),
      canvasRight: Math.round(canvas.right),
      acceptBottom: Math.round(acceptBtn.bottom),
      vh: window.innerHeight,
      vw: window.innerWidth,
    };
  });
  expect(aiStage3Metrics.canvasLeft).toBeGreaterThanOrEqual(0);
  expect(aiStage3Metrics.canvasRight).toBeLessThanOrEqual(aiStage3Metrics.vw);
  expect(aiStage3Metrics.acceptBottom).toBeLessThanOrEqual(aiStage3Metrics.vh);
  await page.locator('.fx-dialog-close-btn').click();

  // 8. BAS Checker & Budget Expenses: zero outer page overflow and readable numeric inputs
  await openMobileNavAndGo(page, 'nav-basCheckerButton');
  await expect(page.getByText('Medicare Income as appears in Z software')).toBeVisible();
  const basCheck = await page.evaluate(() => {
    const pageEl = document.querySelector('.fx-page')!;
    const firstInput = document.querySelector<HTMLInputElement>('.fx-sheet-input')!;
    return {
      pageScrollW: pageEl.scrollWidth,
      pageClientW: pageEl.clientWidth,
      inputWidth: Math.round(firstInput.getBoundingClientRect().width),
    };
  });
  expect(basCheck.pageScrollW).toBeLessThanOrEqual(basCheck.pageClientW);
  expect(basCheck.inputWidth).toBeGreaterThanOrEqual(96);

  await openMobileNavAndGo(page, 'nav-budgetExpensesButton');
  await expect(page.getByText('Daily expenses Calculator')).toBeVisible();
  const budgetOverflow = await page.evaluate(() => {
    const pageEl = document.querySelector('.fx-page')!;
    return { pageScrollW: pageEl.scrollWidth, pageClientW: pageEl.clientWidth };
  });
  expect(budgetOverflow.pageScrollW).toBeLessThanOrEqual(budgetOverflow.pageClientW);

  // 9. Monthly Summary: export buttons are tucked into compact mobile overflow menu; Date column is sticky
  await openMobileNavAndGo(page, 'nav-monthlySummaryButton');
  await expect(page.getByText('Duration of day (0-1)')).toBeVisible();
  await expect(page.getByRole('button', { name: 'One-line export' })).toHaveCount(0);
  const monthlyCheck = await page.evaluate(() => {
    const bar = document.querySelector('.fx-filter-bar')!;
    const card = document.querySelector('.fx-card')!;
    const firstTh = document.querySelector('table.fx-table thead th:first-child')!;
    const secondTh = document.querySelector('table.fx-table thead th:nth-child(2)')!;
    return {
      barBottom: Math.round(bar.getBoundingClientRect().bottom),
      cardTop: Math.round(card.getBoundingClientRect().top),
      firstThPos: getComputedStyle(firstTh).position,
      firstThZ: Number(getComputedStyle(firstTh).zIndex),
      secondThZ: Number(getComputedStyle(secondTh).zIndex),
    };
  });
  expect(monthlyCheck.barBottom).toBeLessThanOrEqual(monthlyCheck.cardTop + 2);
  expect(monthlyCheck.firstThPos).toBe('sticky');
  expect(monthlyCheck.firstThZ).toBeGreaterThan(monthlyCheck.secondThZ);
  await page.getByTestId('mobile-actions-btn').click();
  await expect(page.getByRole('menuitem', { name: 'One-line export' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Full table export' })).toBeVisible();
  await page.keyboard.press('Escape');

  // 10. Settings: zero horizontal overflow and Folder Picker modal fits inside 390px
  await openMobileNavAndGo(page, 'nav-settingsButton');
  await expect(page.getByText('Google Drive document scanning')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Configure folders' }).click();
  await expect(page.getByText('Google Drive watched folders')).toBeVisible();
  const folderDlg = await page.locator('.fx-dialog-box').boundingBox();
  expect(folderDlg).not.toBeNull();
  expect(folderDlg!.x + folderDlg!.width).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Cancel' }).click();

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('tablet viewport (768x1024) arranges grids, stacked splits, aligned roster headers, and visible modal actions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  // 1. Login + Staff Targets 2x2 graphs + 2-up gauges
  await loginAsAdmin(page);
  await page.waitForTimeout(250);
  const targetLayout = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('.fx-tile')).map((el) => {
      const r = el.getBoundingClientRect();
      return {
        left: Math.round(r.left),
        top: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
    });
  });
  expect(targetLayout.length).toBe(6);
  const [g1, g2, g3, g4, m1, m2] = targetLayout;
  expect(Math.abs(g1!.top - g2!.top)).toBeLessThanOrEqual(2);
  expect(g1!.left).toBeLessThan(g2!.left);
  expect(Math.abs(g3!.top - g4!.top)).toBeLessThanOrEqual(2);
  expect(Math.abs(m1!.top - m2!.top)).toBeLessThanOrEqual(2);
  expect(m1!.left).toBeLessThan(m2!.left);
  expect(g1!.height).toBeLessThan(450);

  // 2. Account Payments: Totals stacked above Payments List + single-row balanced filter bar + single-tap row edit
  await openMobileNavAndGo(page, 'nav-accountPaymentsButton');
  await expect(page.getByText('Payments List:')).toBeVisible();
  const splitRects = await page.evaluate(() => {
    const left = document.querySelector('.fx-split-payments-left')!.getBoundingClientRect();
    const right = document.querySelector('.fx-split-payments-right')!.getBoundingClientRect();
    const monthInput = document.querySelector('input[aria-label="Selected Month"]')!.getBoundingClientRect();
    const xeroBtn = document.querySelector('.fx-xero-btn')!.getBoundingClientRect();
    return {
      leftBottom: Math.round(left.bottom),
      rightTop: Math.round(right.top),
      rightWidth: Math.round(right.width),
      barAlignedSingleRow: Math.abs(Math.round(monthInput.bottom) - Math.round(xeroBtn.bottom)) <= 4,
    };
  });
  expect(splitRects.leftBottom).toBeLessThanOrEqual(splitRects.rightTop + 4);
  expect(splitRects.rightWidth).toBeGreaterThan(700);
  expect(splitRects.barAlignedSingleRow).toBe(true);
  await page.locator('.fx-split-payments-right tbody tr').first().click();
  await expect(page.getByText('Edit account payment')).toBeVisible();
  await page.getByLabel('Close').click();

  // 3. Staff Roster: day headers align vertically with shift columns directly below
  await openMobileNavAndGo(page, 'nav-rosterButton');
  await expect(page.getByText('NOW SHOWING THE WEEK OF:')).toBeVisible();
  const rosterAlign = await page.evaluate(() => {
    const headers = Array.from(document.querySelectorAll('.fx-roster-day-header-grid > button')).map((el) =>
      Math.round(el.getBoundingClientRect().left)
    );
    const cols = Array.from(document.querySelectorAll('.fx-roster-shift-grid > div')).map((el) =>
      Math.round(el.getBoundingClientRect().left)
    );
    return { headers, cols };
  });
  expect(rosterAlign.headers.length).toBe(7);
  expect(rosterAlign.cols.length).toBe(7);
  for (let i = 0; i < 4; i++) {
    expect(Math.abs(rosterAlign.headers[i]! - rosterAlign.cols[i]!)).toBeLessThanOrEqual(2);
  }

  // 4. Invoice Tracking + AI Scan queue Review button visible inside 768px without horizontal scroll
  await openMobileNavAndGo(page, 'nav-invoiceTrackingButton');
  await expect(page.getByText('Current Invoices')).toBeVisible();
  await page.getByRole('button', { name: /AI scan/i }).click();
  await expect(page.getByText('Document review queue')).toBeVisible();
  const queueReviewBtn = page.getByRole('button', { name: 'Review', exact: true }).first();
  await expect(queueReviewBtn).toBeVisible();
  const reviewBtnBox = await queueReviewBtn.boundingBox();
  expect(reviewBtnBox).not.toBeNull();
  expect(reviewBtnBox!.x + reviewBtnBox!.width).toBeLessThanOrEqual(768);
  await page.locator('.fx-dialog-close-btn').click();

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
