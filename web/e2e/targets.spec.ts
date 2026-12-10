import { test, expect, type Page } from '@playwright/test';

async function loginToTargets(page: Page) {
  await page.goto('/');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Select Store' })).toBeVisible();
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByText('Number of Scripts', { exact: true })).toBeVisible();
}

test('Staff Targets renders real WTD/MTD/YTD statistics, gauges, period navigation, tooltips, and GP confidentiality', async ({
  page,
}) => {
  await loginToTargets(page);

  await expect(page.getByText('MedsChecks', { exact: true })).toBeVisible();
  await expect(page.getByText('SMS Patients', { exact: true })).toBeVisible();
  await expect(page.getByText('Scripts on File', { exact: true })).toBeVisible();
  await expect(page.getByText('OTC $/Customer', { exact: true })).toBeVisible();
  await expect(page.getByText('GP ($)', { exact: true })).toBeVisible();

  await expect(page.getByLabel('Toggle table view for GP ($)')).toHaveCount(0);
  const gpTile = page.locator('.fx-graph-tile').filter({ hasText: 'GP ($)' });
  const gpHeaderText = await gpTile.locator('.fx-graph-header').innerText();
  expect(gpHeaderText).toMatch(/% (ahead of|behind) Target 1|On Target 1|No Target 1/);
  expect(gpHeaderText).not.toMatch(/\$[0-9]/);

  const scriptsChart = page.getByRole('img', { name: 'Number of Scripts WTD chart' });
  const box = await scriptsChart.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width * 0.25, box!.y + box!.height * 0.5);
  const scriptsTile = page.locator('.fx-graph-tile').filter({ hasText: 'Number of Scripts' });
  await expect(scriptsTile.getByRole('status')).toBeVisible();

  const gpChart = page.getByRole('img', { name: 'GP ($) WTD chart' });
  const gpBox = await gpChart.boundingBox();
  expect(gpBox).not.toBeNull();
  await page.mouse.move(gpBox!.x + gpBox!.width * 0.25, gpBox!.y + gpBox!.height * 0.5);
  const gpTooltip = gpTile.getByRole('status');
  await expect(gpTooltip).toBeVisible();
  expect(await gpTooltip.innerText()).not.toMatch(/\$[0-9]/);

  await page.getByRole('button', { name: 'MTD' }).click();
  await expect(page.getByRole('img', { name: 'Number of Scripts MTD chart' })).toBeVisible();

  await page.getByRole('button', { name: 'YTD' }).click();
  await expect(page.getByRole('img', { name: 'Number of Scripts YTD chart' })).toBeVisible();
  await page.getByLabel('Toggle table view for Number of Scripts').click();
  await expect(page.getByRole('columnheader', { name: /Month/ })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Dec 2026' })).toBeVisible();
  await page.getByLabel('Toggle table view for Number of Scripts').click();

  await page.getByRole('button', { name: 'Previous period' }).click();
  await expect(page.getByRole('button', { name: 'Today' })).toBeVisible();
  await page.getByRole('button', { name: 'Today' }).click();
  await expect(page.getByRole('button', { name: 'Today' })).toHaveCount(0);
});
