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

async function assertPopoverIsOnTop(page: Page, selector: string) {
  const result = await page.evaluate((sel) => {
    const pop = document.querySelector(sel) as HTMLElement | null;
    if (!pop) return { found: false, hits: [] as Array<{ label: string; inside: boolean; tag: string; cls: string }> };
    const r = pop.getBoundingClientRect();
    const points = [
      { label: 'top-center', x: r.left + r.width / 2, y: r.top + 12 },
      { label: 'center', x: r.left + r.width / 2, y: r.top + r.height / 2 },
      { label: 'bottom-center', x: r.left + r.width / 2, y: r.bottom - 12 },
    ];
    const hits = points.map((p) => {
      const el = document.elementFromPoint(p.x, p.y);
      return {
        label: p.label,
        inside: Boolean(el && pop.contains(el)),
        tag: el?.tagName || 'NONE',
        cls: (el as HTMLElement | null)?.className || '',
      };
    });
    return { found: true, hits };
  }, selector);

  expect(result.found, `${selector} should be rendered`).toBe(true);
  for (const h of result.hits) {
    expect(
      h.inside,
      `${selector} point ${h.label} was covered by <${h.tag} class="${h.cls}">`
    ).toBe(true);
  }
}

test('MonthYearSelector, MfxDatePicker, TimePickerInput, and ActionableFilterComboBox render above glass cards and drawers', async ({
  page,
}) => {
  await loginAsAdmin(page);

  // 1. EOD Data Entry: Month picker must appear on top of the "End of Day Values" glass card
  await page.getByTestId('nav-eodDataEntryButton').click();
  await expect(page.getByText('End of Day Values:')).toBeVisible();
  await page.getByLabel('Selected Month').click();
  await expect(page.locator('.fx-month-picker-popup')).toBeVisible();
  await page.waitForTimeout(220);
  await assertPopoverIsOnTop(page, '.fx-month-picker-popup');
  // Clicking a month pill inside the portaled popup selects it and closes cleanly
  await page.locator('.fx-month-picker-popup').getByRole('button', { name: 'Nov' }).click();
  await expect(page.locator('.fx-month-picker-popup')).toHaveCount(0);
  await expect(page.getByLabel('Selected Month')).toHaveValue(/November/);

  // 2. Staff Roster: Date picker in filter bar must appear on top of the roster grid card
  await page.getByTestId('nav-rosterButton').click();
  await expect(page.getByText('NOW SHOWING THE WEEK OF:')).toBeVisible();
  await page.getByLabel(/^Open calendar/).first().click();
  await expect(page.locator('.fx-cal-popover')).toBeVisible();
  await page.waitForTimeout(220);
  await assertPopoverIsOnTop(page, '.fx-cal-popover');
  await page.keyboard.press('Escape');
  await expect(page.locator('.fx-cal-popover')).toHaveCount(0);

  // 3. Roster Add Shift drawer: ComboBox, DatePicker, and TimePicker must appear on top of drawer
  await page.getByLabel('Add new shift').click();
  await expect(page.getByText('Add a new Shift')).toBeVisible();

  await page.locator('.fx-drawer .fx-combo-trigger').first().click();
  await expect(page.locator('.fx-combo-popup')).toBeVisible();
  await page.waitForTimeout(220);
  await assertPopoverIsOnTop(page, '.fx-combo-popup');
  await page.keyboard.press('Escape');

  await page.locator('.fx-drawer').getByLabel(/^Open calendar/).first().click();
  await expect(page.locator('.fx-cal-popover')).toBeVisible();
  await page.waitForTimeout(220);
  await assertPopoverIsOnTop(page, '.fx-cal-popover');
  await page.keyboard.press('Escape');

  await page.locator('.fx-drawer').getByLabel(/^Open time picker/).first().click();
  await expect(page.locator('.fx-time-picker')).toBeVisible();
  await page.waitForTimeout(220);
  await assertPopoverIsOnTop(page, '.fx-time-picker');
  await page.keyboard.press('Escape');
});

test('SlideOverDrawer sits flush below topbar and Targets, EOD, and Monthly Summary fit vertically without scrolling on desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsAdmin(page);

  // 1. Targets view fits vertically without scrolling at 1440x900 AND 1366x768
  for (const vp of [
    { width: 1440, height: 900 },
    { width: 1366, height: 768 },
  ]) {
    await page.setViewportSize(vp);
    await page.waitForTimeout(250);
    const targetsFit = await page.evaluate(() => {
      const content = document.querySelector('.fx-content-pane') as HTMLElement;
      const tiles = Array.from(document.querySelectorAll('.fx-tile')).map((el) =>
        Math.round(el.getBoundingClientRect().bottom)
      );
      return {
        contentOverflow: content.scrollHeight - content.clientHeight,
        tileCount: tiles.length,
        maxTileBottom: Math.max(...tiles),
        vh: window.innerHeight,
      };
    });
    expect(targetsFit.tileCount).toBe(6);
    expect(targetsFit.contentOverflow).toBeLessThanOrEqual(1);
    expect(targetsFit.maxTileBottom).toBeLessThanOrEqual(targetsFit.vh);
  }

  // 2. EOD view fits all 31 rows vertically without scrolling on a standard 1080p desktop viewport, and drawer sits flush below topbar
  await page.setViewportSize({ width: 1920, height: 1020 });
  await page.getByTestId('nav-eodDataEntryButton').click();
  await expect(page.getByText('End of Day Values:')).toBeVisible();
  await page.waitForTimeout(250);
  const eodFit = await page.evaluate(() => {
    const content = document.querySelector('.fx-content-pane') as HTMLElement;
    const tableWrap = document.querySelector('.fx-table-wrap') as HTMLElement;
    const rowCount = document.querySelectorAll('table.fx-table tbody tr').length;
    return {
      contentOverflow: content.scrollHeight - content.clientHeight,
      tableOverflow: tableWrap.scrollHeight - tableWrap.clientHeight,
      rowCount,
    };
  });
  expect(eodFit.rowCount).toBe(31);
  expect(eodFit.contentOverflow).toBeLessThanOrEqual(1);
  expect(eodFit.tableOverflow).toBeLessThanOrEqual(1);

  // Open EOD SlideOverDrawer and confirm zero gap between topbar bottom and drawer top
  await page.locator('tbody tr').first().dblclick();
  await expect(page.getByText(/Modify EOD Values for/)).toBeVisible();
  await page.waitForTimeout(280);
  const drawerPos = await page.evaluate(() => {
    const topbar = document.querySelector('.fx-topbar')!.getBoundingClientRect();
    const drawer = document.querySelector('.fx-drawer')!.getBoundingClientRect();
    const backdrop = document.querySelector('.fx-drawer-backdrop')!.getBoundingClientRect();
    return {
      topbarBottom: Math.round(topbar.bottom),
      drawerTop: Math.round(drawer.top),
      backdropTop: Math.round(backdrop.top),
    };
  });
  expect(Math.abs(drawerPos.drawerTop - drawerPos.topbarBottom)).toBeLessThanOrEqual(1);
  expect(Math.abs(drawerPos.backdropTop - drawerPos.topbarBottom)).toBeLessThanOrEqual(1);
  await page.getByLabel('Close').click();

  // 3. Monthly Summary fits all 31 rows + Totals + Daily Avg vertically without scrolling at 1440x900
  await page.getByTestId('nav-monthlySummaryButton').click();
  await expect(page.getByText('One-line export')).toBeVisible();
  await page.waitForTimeout(250);
  const msFit = await page.evaluate(() => {
    const content = document.querySelector('.fx-content-pane') as HTMLElement;
    const table = document.querySelector('table.fx-table') as HTMLElement;
    const scrollWrap = table.parentElement as HTMLElement;
    const rowCount = table.querySelectorAll('tbody tr').length;
    return {
      contentOverflow: content.scrollHeight - content.clientHeight,
      tableOverflow: scrollWrap.scrollHeight - scrollWrap.clientHeight,
      rowCount,
    };
  });
  expect(msFit.rowCount).toBe(31);
  expect(msFit.contentOverflow).toBeLessThanOrEqual(1);
  expect(msFit.tableOverflow).toBeLessThanOrEqual(1);

  // 4. Roster: hovering a top shift card does not get clipped at the top of the scroll container
  await page.getByTestId('nav-rosterButton').click();
  await expect(page.getByText('NOW SHOWING THE WEEK OF:')).toBeVisible();
  const firstShiftCard = page.locator('.fx-roster-desktop-scroll [style*="cursor: pointer"]').first();
  await expect(firstShiftCard).toBeVisible();
  await firstShiftCard.hover();
  await page.waitForTimeout(260);
  const hoverClip = await page.evaluate(() => {
    const scroll = document.querySelector('.fx-roster-desktop-scroll') as HTMLElement;
    const card = scroll.querySelector('[style*="cursor: pointer"]') as HTMLElement;
    const sr = scroll.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    return {
      topClearance: cr.top - sr.top,
      leftClearance: cr.left - sr.left,
    };
  });
  expect(hoverClip.topClearance).toBeGreaterThanOrEqual(3);
  expect(hoverClip.leftClearance).toBeGreaterThanOrEqual(3);

  // 5. Roster week view at tablet (900px) and narrow desktop (1150px): scrolling right reveals full Sunday with zero cutoff
  for (const width of [900, 1150]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(200);
    const boardCheck = await page.evaluate(() => {
      const wrap = document.querySelector('.fx-roster-board-wrap') as HTMLElement | null;
      if (!wrap) return null;
      wrap.scrollLeft = wrap.scrollWidth;
      const wr = wrap.getBoundingClientRect();
      const headers = Array.from(document.querySelectorAll('.fx-roster-day-header-grid > button')).map((el) =>
        el.getBoundingClientRect()
      );
      const cols = Array.from(document.querySelectorAll('.fx-roster-shift-grid > div')).map((el) =>
        el.getBoundingClientRect()
      );
      const sunH = headers[6];
      const sunC = cols[6];
      const maxMisalign = Math.max(
        ...headers.map((h, i) => Math.abs(Math.round(h.left - cols[i]!.left)))
      );
      return {
        headerCount: headers.length,
        sunHeaderW: Math.round(sunH.width),
        sunHeaderRight: Math.round(sunH.right),
        sunColRight: Math.round(sunC.right),
        wrapRight: Math.round(wr.right),
        maxMisalign,
      };
    });
    expect(boardCheck).not.toBeNull();
    expect(boardCheck!.headerCount).toBe(7);
    expect(boardCheck!.sunHeaderW).toBeGreaterThanOrEqual(158);
    expect(boardCheck!.sunHeaderRight).toBeLessThanOrEqual(boardCheck!.wrapRight + 2);
    expect(boardCheck!.sunColRight).toBeLessThanOrEqual(boardCheck!.wrapRight + 2);
    expect(boardCheck!.maxMisalign).toBeLessThanOrEqual(2);
  }
});
