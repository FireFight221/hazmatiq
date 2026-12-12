import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const origin = process.env.EMERGENZ_SMOKE_ORIGIN || 'http://127.0.0.1:4178';
const get = async (path) => {
  const response = await fetch(origin + path);
  assert.equal(response.status, 200, path);
  return response.json();
};
const coverage = await get('/api/chemicals/library');
assert.equal(coverage.chemicalCompanion.recordCount, 1459);
assert.equal(coverage.chemicalCompanion.synonymCount, 13570);
assert.equal(coverage.niosh.recordCount, 677);
assert.equal(coverage.cameo.recordCount, 5094);
assert.equal(coverage.cameo.governmentFieldRecordCount, 3555);
await get('/api/manifest');
await get('/api/facilities');
await mkdir('artifacts', { recursive: true });

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
try {
  for (const width of [1440, 768, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const panel = page.locator('#chemical-reference-library');
    const source = page.locator('#chemical-library-source');
    const query = page.locator('#chemical-library-query');
    const results = page.locator('#chemical-library-results');
    const status = page.locator('#chemical-library-status');
    const profile = page.locator('#chemical-library-reference');
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Open Hazard ID', exact: true }).first().click();
    await panel.locator('summary').click();
    await page.waitForFunction(() => document.getElementById('chemical-library-coverage').textContent.includes('5,094'));
    await page.waitForFunction(() => document.getElementById('chemical-library-status').textContent.includes('1,459'));
    assert.equal(await results.locator('button').count(), 25);
    await page.locator('#chemical-library-next').click();
    await page.waitForFunction(() => document.getElementById('chemical-library-status').textContent.startsWith('26–50'));
    await source.selectOption('niosh');
    await query.fill('ammonia');
    await page.locator('#chemical-library-form button[type="submit"]').click();
    await results.getByRole('button', { name: /^Ammonia · / }).first().click();
    await profile.waitFor({ state: 'visible' });
    assert.match(await profile.textContent(), /does not enable operational modeling/);
    assert.equal(await profile.getByRole('link', { name: 'Original CDC/NIOSH source' }).count(), 1);
    await profile.getByRole('button', { name: 'Close reference' }).click();
    await source.selectOption('cameo');
    await query.fill('ammonia');
    await page.locator('#chemical-library-form button[type="submit"]').click();
    await results.getByRole('button', { name: /^AMMONIA, ANHYDROUS · /i }).first().click();
    await profile.waitFor({ state: 'visible' });
    assert.match(await profile.textContent(), /restricted and unattributed fields excluded/);
    assert.equal(await profile.getByRole('link', { name: 'Original NOAA CAMEO source' }).count(), 1);
    // The app uses dark text on white inputs, including the native select.
    for (const locator of [source, query]) {
      const style = await locator.evaluate(el => {
        const css = getComputedStyle(el);
        return { text: css.color, fill: css.webkitTextFillColor, background: css.backgroundColor };
      });
      assert.equal(style.text, 'rgb(11, 32, 51)');
      assert.equal(style.fill, 'rgb(11, 32, 51)');
      assert.equal(style.background, 'rgb(255, 255, 255)');
    }
    const box = await panel.boundingBox();
    assert.ok(box && box.x >= -1 && box.x + box.width <= width + 1, 'reference panel fits viewport');
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `artifacts/chemical-reference-${width}.png` });
    // Verify the same browser still receives the current library after reload.
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, { }, { timeout: 60000 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Open Hazard ID', exact: true }).first().click();
    if ((await panel.getAttribute('open')) === null) await panel.locator('summary').click();
    await page.waitForFunction(() => document.getElementById('chemical-library-coverage').textContent.includes('5,094'));
    console.log(`PASS: ${width}px, master pagination, NIOSH/CAMEO references and reload`);
    await page.close();
  }
} finally {
  await browser.close();
}
