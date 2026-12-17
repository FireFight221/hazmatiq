import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const baseUrl = process.env.PLUME_BROWSER_BASE_URL || 'http://127.0.0.1:3312/';
const screenshotPath = process.env.PLUME_BROWSER_SCREENSHOT || 'artifacts/plume-browser-smoke-ammonia.png';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const apiRuns = [];
const pageErrors = [];

page.on('pageerror', (error) => pageErrors.push(String(error)));
page.on('response', async (response) => {
  if (!/\/api\/plume\/(availability|run)(?:\?|$)/.test(response.url())) return;
  apiRuns.push({ url: response.url(), status: response.status() });
});

const waitFor = async (locator, state = 'visible', timeout = 30000) => locator.waitFor({ state, timeout });

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('.app-primary-nav [data-view="lookup"]').click();
  await page.locator('#chemical-search').fill('ammonia');
  await page.waitForTimeout(500);
  await page.locator('#chemical-search-suggestions [role="option"] button').first().click();
  await waitFor(page.locator('#chemical-name'), 'visible', 30000);
  await page.locator('#open-plume-btn').click();
  await waitFor(page.locator('#plume'), 'visible', 30000);

  await page.locator('#plume-map-address-input').fill('33.1649, -86.7900');
  await page.locator('#plume-map-address-form button[type="submit"]').click();
  assert.equal(await page.locator('#plot-plume-btn').isDisabled(), true, 'Plot must stay disabled during workspace refresh');

  await page.locator('#plume-weather-source').selectOption('manual');
  await page.locator('#plume-release-quantity').fill('10');
  await page.locator('#plume-release-unit').selectOption('lb-sec');
  await page.locator('#plume-release-duration').fill('10');
  await page.locator('#plume-wind-speed').fill('7');
  await page.locator('#plume-wind-direction').fill('270');
  await page.locator('#plume-temperature').fill('68');

  await page.waitForFunction(() => document.querySelector('#plume-live-status')?.textContent?.includes('Location and weather updated'), null, { timeout: 30000 });
  await page.waitForTimeout(1200);
  assert.equal(apiRuns.filter((request) => /\/api\/plume\/run(?:\?|$)/.test(request.url)).length, 0, 'No automatic plume run may precede release-phase confirmation');
  const readinessText = [
    await page.locator('#plume-input-status').textContent(),
    await page.locator('#plume-readiness-reason').textContent(),
    await page.locator('#plume-command-readiness-release-detail').textContent(),
  ].join(' ');
  assert.match(readinessText, /Release Phase|release phase/i);

  await page.locator('details[aria-label="Editable container planning profile"]').click();
  await page.locator('#container-release-phase').selectOption({ label: 'Gas / vapor' });
  const runResponse = page.waitForResponse((response) => /\/api\/plume\/run(?:\?|$)/.test(response.url()), { timeout: 30000 });
  await page.locator('#plot-plume-btn').click();
  const response = await runResponse;
  assert.equal(response.status(), 200, 'Plot Plume must receive a successful modeled response');
  try {
    await page.waitForFunction(() => document.querySelector('#plume-result-summary')?.textContent?.includes('Planning plume plotted'), null, { timeout: 30000 });
  } catch (error) {
    console.error('Plume completion diagnostics', JSON.stringify(await page.evaluate(() => ({
      summary: document.querySelector('#plume-result-summary')?.textContent || '',
      inputStatus: document.querySelector('#plume-input-status')?.textContent || '',
      overlayStatus: document.querySelector('#plume-overlay-status')?.textContent || '',
      liveStatus: document.querySelector('#plume-live-status')?.textContent || '',
      bodyText: document.body.innerText.slice(-1200),
    }))));
    console.error('Browser page errors', pageErrors);
    throw error;
  }

  assert.match(await page.locator('#plume-zone-meaning-summary').textContent(), /AEGL-3.*AEGL-2.*AEGL-1/);
  assert.ok(await page.locator('#plume-zone-opacity').isVisible(), 'AEGL opacity control must remain visible in the map toolbar');
  assert.ok(await page.locator('#plume-aegl-legend').isVisible(), 'AEGL legend must remain visible over the map');
  await page.locator('#plume-zone-opacity').fill('0.65');
  assert.equal(await page.locator('#plume-zone-opacity-value').textContent(), '65%', 'AEGL opacity must update without rerunning the model');
  assert.equal(await page.locator('[data-plume-layer="zones"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('[data-plume-layer="centerline"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('[data-plume-layer="ergProtective"]').getAttribute('aria-pressed'), 'false');
  assert.ok(await page.locator('#plume-gis-map canvas').count(), 'The plume map renderer must be present');
  assert.deepEqual(pageErrors, [], `Browser page errors: ${pageErrors.join('; ')}`);

  await mkdir('artifacts', { recursive: true });
  await page.screenshot({ path: screenshotPath, fullPage: true });
  console.log(JSON.stringify({
    pass: true,
    baseUrl,
    screenshotPath,
    plumeRuns: apiRuns.filter((request) => /\/api\/plume\/run(?:\?|$)/.test(request.url)),
    modeledLayers: { zones: true, centerline: true, ergProtective: false },
  }, null, 2));
} finally {
  await browser.close();
}
