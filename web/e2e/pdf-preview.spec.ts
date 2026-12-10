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

/**
 * Builds a minimal valid PDF with an optional /Rotate entry and a solid black rectangle
 * positioned near the bottom of the raw MediaBox (y = 60..140 in PDF bottom-up user space).
 * - With /Rotate 0: the bar renders near the BOTTOM of the canvas.
 * - With /Rotate 180: PDF viewers rotate the page 180°, so the bar renders upright near the TOP.
 */
function buildPdfWithBottomBar(rotateDeg: number): Buffer {
  const stream = '0 0 0 rg 100 60 395 80 re f\n';
  const rotateEntry = rotateDeg ? `/Rotate ${rotateDeg} ` : '';
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
    `3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ${rotateEntry}/Contents 4 0 R >> endobj\n`,
    `4 0 obj << /Length ${Buffer.byteLength(stream, 'utf8')} >> stream\n${stream}endstream\nendobj\n`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

async function openInvoiceReviewPdf(page: Page, isMobile = false) {
  if (isMobile) {
    await page.getByLabel('Open navigation menu').click();
  }
  await page.getByTestId('nav-invoiceTrackingButton').click();
  await expect(page.getByPlaceholder('Search invoices...')).toBeVisible();
  await page.getByRole('button', { name: /AI scan/i }).click();
  await expect(page.getByText('Document review queue')).toBeVisible();

  // Open the Statement batch (batch 102) so we can also exercise Statement <-> Invoice PDF toggle
  const statementRow = page.locator('tr, .fx-ai-mobile-card, .fx-mobile-card').filter({ hasText: 'Symbion_Statement_Dec2026.pdf' }).first();
  await statementRow.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(page.getByText('Statement reconciliation')).toBeVisible();

  // Click Review on the first scanned row
  await page.getByRole('button', { name: 'Review', exact: true }).first().click();
  await expect(page.getByText('Document details')).toBeVisible();
  await expect(page.locator('canvas').first()).toBeVisible();
}

async function inspectPdfCanvas(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas') as HTMLCanvasElement | null;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width === 0 || canvas.height === 0) {
      return {
        backingW: canvas.width,
        backingH: canvas.height,
        cssW: rect.width,
        cssH: rect.height,
        totalInk: 0,
        topInk: 0,
        bottomInk: 0,
        leftInk: 0,
        rightInk: 0,
      };
    }
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let totalInk = 0;
    let topInk = 0;
    let bottomInk = 0;
    let leftInk = 0;
    let rightInk = 0;
    const midY = Math.floor(height / 2);
    const midX = Math.floor(width / 2);
    // Sample every 2nd pixel for speed
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const i = (y * width + x) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const a = data[i + 3];
        if (a > 200 && (r < 220 || g < 220 || b < 220)) {
          totalInk++;
          if (y < midY) topInk++;
          else bottomInk++;
          if (x < midX) leftInk++;
          else rightInk++;
        }
      }
    }
    return {
      backingW: width,
      backingH: height,
      cssW: rect.width,
      cssH: rect.height,
      totalInk,
      topInk,
      bottomInk,
      leftInk,
      rightInk,
    };
  });
}

test.describe('Invoice Review PDF Preview', () => {
  test('renders non-blank PDF on desktop and toggles cleanly between Statement and Invoice PDFs', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    await loginAsAdmin(page);
    await openInvoiceReviewPdf(page, false);

    // Wait for actual PDF ink to finish painting (catches blank-canvas render race)
    await expect.poll(async () => (await inspectPdfCanvas(page))?.totalInk ?? 0, { timeout: 10000 }).toBeGreaterThan(200);
    const stmtMetrics = await inspectPdfCanvas(page);
    expect(stmtMetrics).not.toBeNull();
    expect(stmtMetrics!.topInk).toBeGreaterThan(100);
    expect(stmtMetrics!.backingW).toBeGreaterThanOrEqual(Math.floor(stmtMetrics!.cssW * 1.4));

    // Toggle to linked Invoice PDF and back to Statement PDF
    await page.getByRole('button', { name: 'Invoice PDF' }).click();
    await expect(page.getByRole('button', { name: 'Statement PDF' })).toBeVisible();
    await expect.poll(async () => (await inspectPdfCanvas(page))?.totalInk ?? 0, { timeout: 10000 }).toBeGreaterThan(200);

    await page.getByRole('button', { name: 'Statement PDF' }).click();
    await expect(page.getByRole('button', { name: 'Invoice PDF' })).toBeVisible();
    await expect.poll(async () => (await inspectPdfCanvas(page))?.totalInk ?? 0, { timeout: 10000 }).toBeGreaterThan(200);

    expect(errors).toEqual([]);
  });

  test('honors intrinsic /Rotate 180 metadata (does not default upside down) and rotates clockwise from upright', async ({ page }) => {
    const rotatedPdf = buildPdfWithBottomBar(180);
    await page.route('**/api/document-ai/review-documents/*/pdf*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        body: rotatedPdf,
      });
    });

    await loginAsAdmin(page);
    await openInvoiceReviewPdf(page, false);

    await expect.poll(async () => (await inspectPdfCanvas(page))?.totalInk ?? 0, { timeout: 10000 }).toBeGreaterThan(500);
    const upright = await inspectPdfCanvas(page);
    expect(upright).not.toBeNull();
    // With /Rotate 180 respected, the raw bottom bar MUST appear upright in the TOP half of the canvas
    expect(upright!.topInk).toBeGreaterThan(500);
    expect(upright!.bottomInk).toBe(0);
    expect(upright!.cssH).toBeGreaterThan(upright!.cssW);

    // Click Rotate 90° clockwise: landscape page, and the top bar rotates to the RIGHT half
    await page.getByRole('button', { name: 'Rotate 90 degrees' }).click();
    await expect
      .poll(async () => {
        const m = await inspectPdfCanvas(page);
        return m ? m.cssW > m.cssH && m.rightInk > 500 && m.leftInk === 0 : false;
      }, { timeout: 10000 })
      .toBe(true);
  });

  test('renders crisp HiDPI PDF canvas on mobile (390x844 @ 3x DPR)', async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    try {
      await loginAsAdmin(page);
      await openInvoiceReviewPdf(page, true);

      await expect.poll(async () => (await inspectPdfCanvas(page))?.totalInk ?? 0, { timeout: 10000 }).toBeGreaterThan(200);
      const mobile = await inspectPdfCanvas(page);
      expect(mobile).not.toBeNull();
      // Fits comfortably inside the 390px phone screen in CSS pixels
      expect(mobile!.cssW).toBeLessThanOrEqual(390);
      expect(mobile!.cssW).toBeGreaterThan(250);
      // Backing pixel buffer is oversampled >= 2.5x CSS dimensions so text stays razor-sharp on Retina mobile screens
      expect(mobile!.backingW).toBeGreaterThanOrEqual(Math.floor(mobile!.cssW * 2.5));
      expect(mobile!.backingH).toBeGreaterThanOrEqual(Math.floor(mobile!.cssH * 2.5));
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
