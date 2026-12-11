import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const baseUrl = process.env.PLUME_BROWSER_BASE_URL || 'http://127.0.0.1:3312/';
const artifactDir = process.env.PLUME_BROWSER_ARTIFACT_DIR || 'artifacts';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const responses = [];
const pageErrors = [];

page.on('pageerror', (error) => pageErrors.push(String(error)));
page.on('response', (response) => {
  if (/\/api\/(plume\/run|incidents)(?:[/?]|$)/.test(response.url())) {
    responses.push({ url: response.url(), method: response.request().method(), status: response.status() });
  }
});

const runResponses = () => responses.filter((item) => /\/api\/plume\/run(?:[/?]|$)/.test(item.url));
const incidentWrites = () => responses.filter((item) => /\/api\/incidents(?:[/?]|$)/.test(item.url) && item.method !== 'GET');
const waitFor = async (locator, state = 'visible', timeout = 30000) => locator.waitFor({ state, timeout });
const text = async (selector) => (await page.locator(selector).textContent()) || '';
const selectBasicPhase = async () => page.locator('#container-release-phase').selectOption({ label: 'Gas / vapor' });

async function fillValidRelease() {
  await page.locator('#plume-weather-source').selectOption('manual');
  await page.locator('#plume-release-quantity').fill('10');
  await page.locator('#plume-release-unit').selectOption('lb-sec');
  await page.locator('#plume-release-duration').fill('10');
  await page.locator('#plume-wind-speed').fill('7');
  await page.locator('#plume-wind-direction').fill('270');
  await page.locator('#plume-temperature').fill('68');
  await selectBasicPhase();
}

async function plotAndWait() {
  const before = runResponses().length;
  const responsePromise = page.waitForResponse((response) => /\/api\/plume\/run(?:[/?]|$)/.test(response.url()), { timeout: 30000 });
  await page.locator('#plot-plume-btn').click();
  const response = await responsePromise;
  if (response.status() !== 200) {
    throw new Error(`modeled plume request returned ${response.status()}: ${await response.text()}`);
  }
  await page.waitForFunction(() => document.querySelector('#plume-result-summary')?.textContent?.includes('Planning plume plotted'), null, { timeout: 30000 });
  assert.equal(runResponses().length, before + 1, 'exactly one modeled request should be added');
}

async function localStorageSnapshot() {
  return page.evaluate(() => Object.fromEntries(Object.entries(localStorage).map(([key, value]) => [key, value])));
}

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });

  // Standalone plotting must work from direct release inputs and must not
  // create a local or server incident record.
  await page.locator('.app-primary-nav [data-view="lookup"]').click();
  await page.locator('#chemical-search').fill('ammonia');
  await page.waitForTimeout(500);
  await page.locator('#chemical-search-suggestions [role="option"] button').first().click();
  await waitFor(page.locator('#chemical-name'));
  await page.locator('#open-plume-btn').click();
  await waitFor(page.locator('#plume'));
  assert.equal(await page.locator('#plume-release-calculator').getAttribute('open'), null, 'advanced calculator must start collapsed');
  assert.equal(await page.locator('details.container-profile').getAttribute('open'), null, 'container details must start collapsed');
  await page.locator('#plume-map-address-input').fill('33.1649, -86.7900');
  await page.locator('#plume-map-address-form button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('#plume-live-status')?.textContent?.includes('Location and weather updated'), null, { timeout: 30000 });
  await fillValidRelease();
  await plotAndWait();
  assert.equal(incidentWrites().length, 0, 'standalone plotting must not write incidents');
  const standaloneSnapshot = await localStorageSnapshot();
  const incidentStorage = Object.entries(standaloneSnapshot).filter(([key]) => /incident/i.test(key));
  assert.ok(incidentStorage.every(([, value]) => !/ammonia/i.test(value)), 'standalone plotting must not create an incident record');
  await page.screenshot({ path: `${artifactDir}/plume-browser-standalone.png`, fullPage: true });

  // Repeated standalone plotting must remain idempotent with respect to
  // incident history and continue to return a fresh modeled result.
  await plotAndWait();
  assert.equal(incidentWrites().length, 0, 'repeated standalone plotting must not create incidents');

  // Create a real active incident through the Command UI.
  await page.locator('.app-primary-nav [data-view="overview"]').click();
  await page.locator('#overview-start-incident-btn').click();
  await waitFor(page.locator('#incident'));
  await page.locator('[data-incident-command-action="start"]').click();
  await page.locator('details.incident-command-operational-details').click();
  await page.locator('#ic-edit-scene-btn').click();
  await page.locator('#incidentName').fill('Browser plume persistence acceptance');
  await page.locator('#incident-coordinates-input').fill('33.1649, -86.7900');
  await page.locator('#incident-coordinates-input').dispatchEvent('change');
  await page.locator('#save-incident-brief-btn').click();
  await page.locator('#incident-product').fill('ammonia');
  await page.waitForTimeout(500);
  await page.locator('#incident-product-suggestions [role="option"] button').first().click();
  await page.waitForFunction(() => document.querySelector('#incident-product')?.value?.toLowerCase().includes('ammonia'), null, { timeout: 30000 });
  await page.locator('#ic-plume-open-btn').click();
  await waitFor(page.locator('#plume'));
  await page.locator('#plume-map-address-input').fill('33.1649, -86.7900');
  await page.locator('#plume-map-address-form button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('#plume-live-status')?.textContent?.includes('Location and weather updated'), null, { timeout: 30000 });
  await fillValidRelease();
  await plotAndWait();
  const activeRunCount = runResponses().length;
  const activeIncidentId = await page.evaluate(() => localStorage.getItem(Object.keys(localStorage).find((key) => /active.*incident|incident.*active/i.test(key)) || ''));
  assert.ok(activeIncidentId, 'active incident must have a local active pointer');
  await page.screenshot({ path: `${artifactDir}/plume-browser-active-incident.png`, fullPage: true });

  // Reopen the plume workspace by reloading the app. A saved result must be
  // rendered without issuing a new plume request.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#overview-resume-incident-btn').click();
  await waitFor(page.locator('#incident'));
  await page.locator('#ic-plume-open-btn').click();
  await waitFor(page.locator('#plume'));
  await page.waitForFunction(() => /Saved run|retained/.test(document.querySelector('#plume-live-status')?.textContent || ''), null, { timeout: 30000 });
  assert.equal(runResponses().length, activeRunCount, 'reopening an incident must not invalidate or rerun the saved plume');
  assert.equal(await page.locator('[data-plume-layer="zones"]').getAttribute('aria-pressed'), 'true');
  await page.screenshot({ path: `${artifactDir}/plume-browser-reopened.png`, fullPage: true });

  // A weather reassessment retains the footprint and marks it stale until a
  // successful replacement calculation is available.
  await page.locator('#plume-wind-direction').fill('180');
  await page.locator('#plume-wind-direction').dispatchEvent('change');
  await page.waitForTimeout(400);
  assert.match(await text('#plume-layers-status'), /retained|reassessment/i);
  assert.equal(await page.locator('[data-plume-layer="zones"]').getAttribute('aria-pressed'), 'true');

  // Failed recalculation must not erase the last valid modeled footprint.
  await page.locator('#plume-release-quantity').fill('');
  await page.locator('#plot-plume-btn').click();
  await page.waitForFunction(() => document.querySelector('#plume-input-status')?.dataset.state === 'warning' || /Missing|Cannot plot|failed/i.test(document.querySelector('#plume-input-status')?.textContent || ''), null, { timeout: 30000 });
  assert.equal(await page.locator('[data-plume-layer="zones"]').getAttribute('aria-pressed'), 'true');
  assert.match(await text('#plume-result-summary'), /retained|recalculate/i);
  await page.screenshot({ path: `${artifactDir}/plume-browser-failed-recalculation.png`, fullPage: true });

  // Restore a valid input and verify the replacement succeeds.
  await page.locator('#plume-release-quantity').fill('12');
  await plotAndWait();
  assert.equal(await page.locator('[data-plume-layer="zones"]').getAttribute('aria-pressed'), 'true');

  // Command, Live Map, and history must continue to point at the same active
  // incident; standalone work above must not have created an extra record.
  await page.locator('.app-primary-nav [data-view="incident"]').click();
  await waitFor(page.locator('#incident'));
  await page.locator('#ic-command-tools-toggle').click().catch(() => {});
  await page.locator('[data-command-view="map"]:visible').first().click();
  await waitFor(page.locator('#map'));
  assert.ok(await page.locator('#live-gis-map').count(), 'Live Map must remain reachable from Command');
  const afterSnapshot = await localStorageSnapshot();
  const incidentArrays = Object.entries(afterSnapshot)
    .filter(([key]) => /incident/i.test(key))
    .flatMap(([, value]) => { try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch { return []; } });
  assert.equal(incidentArrays.filter((record) => record?.incidentId === activeIncidentId).length, 1, 'one active incident record must remain after plotting');
  assert.deepEqual(pageErrors, [], `browser page errors: ${pageErrors.join('; ')}`);
  await mkdir(artifactDir, { recursive: true });
  console.log(JSON.stringify({
    pass: true,
    baseUrl,
    modeledRuns: runResponses().length,
    incidentWrites: incidentWrites().length,
    activeIncidentId,
    screenshots: [
      `${artifactDir}/plume-browser-standalone.png`,
      `${artifactDir}/plume-browser-active-incident.png`,
      `${artifactDir}/plume-browser-reopened.png`,
      `${artifactDir}/plume-browser-failed-recalculation.png`,
    ],
  }, null, 2));
} catch (error) {
  console.error(JSON.stringify({
    pass: false,
    error: String(error?.stack || error),
    pageErrors,
    recentResponses: responses.slice(-20),
    diagnostics: await page.evaluate(() => ({
      view: document.documentElement.dataset.activePage,
      live: document.querySelector('#plume-live-status')?.textContent || '',
      input: document.querySelector('#plume-input-status')?.textContent || '',
      result: document.querySelector('#plume-result-summary')?.textContent || '',
      controls: Object.fromEntries(['plume-release-type', 'plume-release-quantity', 'plume-release-duration', 'container-release-phase', 'plume-weather-source', 'plume-wind-direction'].map((id) => [id, document.getElementById(id)?.value || ''])),
      body: document.body.innerText.slice(-1600),
    })).catch(() => ({})),
  }, null, 2));
  process.exitCode = 1;
} finally {
  await browser.close();
}
