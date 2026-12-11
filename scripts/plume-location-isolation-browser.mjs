import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseUrl = process.env.PLUME_BROWSER_BASE_URL || 'http://127.0.0.1:3312/';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const plumeRuns = [];
page.on('response', (response) => {
  if (/\/api\/plume\/run(?:\?|$)/.test(response.url())) plumeRuns.push(response.status());
});

const waitFor = (locator, state = 'visible') => locator.waitFor({ state, timeout: 30000 });
const mapBounds = async () => page.locator('#plume-gis-map').boundingBox();
const labelReport = async () => {
  const map = await mapBounds();
  return page.locator('.initial-isolation-label').evaluateAll((nodes) => nodes.map((node) => {
    const rect = node.getBoundingClientRect();
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  })).then((labels) => ({ map, labels }));
};

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.app-primary-nav [data-view="lookup"]').click();
  await page.locator('#chemical-search').fill('ammonia');
  await page.waitForTimeout(500);
  await page.locator('#chemical-search-suggestions [role="option"] button').first().click();
  await waitFor(page.locator('#chemical-name'));
  await page.locator('#open-plume-btn').click();
  await waitFor(page.locator('#plume'));
  await page.locator('#plume-map-address-input').fill('33.1649, -86.7900');
  await page.locator('#plume-map-address-form button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('#plume-live-status')?.textContent?.includes('Location and weather updated'), null, { timeout: 30000 });

  await page.waitForFunction(() => typeof syncInitialIsolationLabelMarkers === 'function' && typeof plumeMap !== 'undefined' && plumeMap, null, { timeout: 30000 });
  await page.evaluate(() => {
    const center = { lat: 33.1649, lon: -86.79 };
    const rings = [
      { id: 'small', radiusM: 400, label: 'SMALL SPILL · ISOLATE 1,300 ft (400 m)', basis: 'ERG 2024 Table 1' },
      { id: 'large', radiusM: 900, label: 'LARGE SPILL · ISOLATE 2,950 ft (900 m)', basis: 'ERG 2024 Table 3' },
      { id: 'fire', radiusM: 1200, label: 'IF TANK IN FIRE · ISOLATE 3,940 ft (1,200 m)', basis: 'ERG 2024 Orange Guide' },
    ];
    plumeInitialIsolationGeoJson = initialIsolationGeoJson(center, rings);
    plumeInitialIsolationMode = 'on';
    syncPlumeInitialIsolationVisibility();
  });
  await waitFor(page.locator('.initial-isolation-label').first());
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(250);
    const report = await labelReport();
    assert.ok(report.labels.length > 0, `labels rendered at ${viewport.width}px`);
    for (const label of report.labels) {
      assert.ok(label.left >= report.map.x && label.right <= report.map.x + report.map.width, `label contained horizontally at ${viewport.width}px`);
      assert.ok(label.top >= report.map.y && label.bottom <= report.map.y + report.map.height, `label contained vertically at ${viewport.width}px`);
    }
    for (let i = 0; i < report.labels.length; i += 1) {
      for (let j = i + 1; j < report.labels.length; j += 1) {
        const a = report.labels[i];
        const b = report.labels[j];
        assert.ok(!(a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top), `labels do not overlap at ${viewport.width}px`);
      }
    }
    const compass = await page.locator('#plume-nav-compass').boundingBox();
    if (compass) {
      await page.mouse.move(compass.x + compass.width / 2, compass.y + compass.height / 2);
      await page.mouse.down();
      await page.mouse.move(compass.x + compass.width / 2 + 24, compass.y + compass.height / 2 - 16);
      await page.mouse.up();
    }
    await page.locator('[data-plume-camera="zoom-in"]').click();
    await page.waitForTimeout(180);
    const afterCamera = await labelReport();
    assert.ok(afterCamera.labels.length === report.labels.length, `camera changes do not duplicate labels at ${viewport.width}px`);
    await page.locator('[data-plume-camera="tilt-toggle"]').click();
    await page.waitForTimeout(180);
    const afterPitch = await labelReport();
    for (const label of afterPitch.labels) {
      assert.ok(label.left >= afterPitch.map.x && label.right <= afterPitch.map.x + afterPitch.map.width, `pitched label contained at ${viewport.width}px`);
      assert.ok(label.top >= afterPitch.map.y && label.bottom <= afterPitch.map.y + afterPitch.map.height, `pitched label contained vertically at ${viewport.width}px`);
    }
  }
  await page.evaluate(() => { plumeInitialIsolationMode = 'off'; syncPlumeInitialIsolationVisibility(); });
  assert.equal(await page.locator('.initial-isolation-label').count(), 0, 'hiding isolation removes all labels');
  assert.equal(await page.locator('.initial-isolation-label-overlay').count(), 0, 'hiding isolation removes leader-line overlay');
  await page.evaluate(() => { plumeInitialIsolationMode = 'on'; syncPlumeInitialIsolationVisibility(); });
  await waitFor(page.locator('.initial-isolation-label').first());
  await page.locator('[data-plume-map-view="street"]').click();
  await page.waitForTimeout(700);
  assert.ok(await page.locator('.initial-isolation-label').count() > 0, 'labels survive street mode');
  await page.locator('[data-plume-map-view="satellite"]').click();
  await page.waitForTimeout(700);
  assert.ok(await page.locator('.initial-isolation-label').count() > 0, 'labels survive satellite mode');
  const toolbar = await page.locator('#plume-map-controls').boundingBox();
  assert.ok(toolbar && toolbar.height <= 56, 'map controls use a compact tactical toolbar');
  assert.ok(await page.locator('#plume-map-controls [data-plume-layer="ergProtective"]').isVisible(), 'ERG protective action remains an immediate toolbar button');
  await page.locator('#plume-map-controls [data-plume-layer="ergProtective"]').click();
  await page.waitForTimeout(700);
  assert.ok(await page.locator('#plume-map-controls [data-plume-layer="ergProtective"].active').count() === 1, 'ERG protective action plots independently before a plume');
  await page.locator('#plume-map-controls [data-plume-layer="ergProtective"]').click();

  await page.locator('#plume-weather-source').selectOption('manual');
  await page.locator('#plume-release-quantity').fill('10');
  await page.locator('#plume-release-unit').selectOption('lb-sec');
  await page.locator('#plume-release-duration').fill('10');
  await page.locator('#plume-wind-speed').fill('7');
  await page.locator('#plume-wind-direction').fill('270');
  await page.locator('#plume-temperature').fill('68');
  await page.locator('details[aria-label="Editable container planning profile"]').click();
  await page.locator('#container-release-phase').selectOption({ label: 'Gas / vapor' });
  const plotResponse = page.waitForResponse((response) => /\/api\/plume\/run(?:\?|$)/.test(response.url()), { timeout: 30000 });
  await page.locator('#plot-plume-btn').click();
  assert.equal((await plotResponse).status(), 200, 'baseline plume result renders before location lock checks');
  await page.waitForFunction(() => document.querySelector('#plume-result-summary')?.textContent?.includes('Planning plume plotted'), null, { timeout: 30000 });

  const plumeFeatureCount = await page.evaluate(() => currentThreatZoneGeoJson?.features?.length || 0);
  const plumeTitle = await page.evaluate(() => activePlumeCommand?.title || '');
  await page.locator('#plume-map-controls [data-plume-layer="ergProtective"]').click();
  await page.waitForTimeout(700);
  assert.equal(await page.evaluate(() => currentThreatZoneGeoJson?.features?.length || 0), plumeFeatureCount, 'ERG overlay preserves calculated plume geometry');
  assert.equal(await page.evaluate(() => activePlumeCommand?.title || ''), plumeTitle, 'ERG overlay preserves plume command result');

  const beforeLocation = await page.locator('#plume-map-address-input').inputValue();
  await page.locator('#plume-recenter-release-btn').click();
  await page.locator('#plume-recenter-incident-btn').click();
  await page.locator('#plume-map-maximize-btn').click();
  await page.waitForTimeout(250);
  await page.locator('#plume-map-minimize-btn').click();
  assert.equal(await page.locator('#plume-map-address-input').inputValue(), beforeLocation, 'recenter and fullscreen controls preserve release coordinates');
  const canvas = page.locator('#plume-gis-map canvas');
  const box = await canvas.boundingBox();
  assert.ok(box, 'plume map canvas rendered');
  await canvas.click({ position: { x: box.width * 0.2, y: box.height * 0.7 } });
  await page.waitForTimeout(350);
  assert.equal(await page.locator('#plume-map-address-input').inputValue(), beforeLocation, 'ordinary map click cannot move locked release location');
  await page.evaluate(() => { window.confirm = () => true; });
  await page.locator('#change-plume-release-location-btn').click();
  assert.equal(await page.evaluate(() => plumeLocationChangeArmed), true, 'explicit relocation workflow arms the release pin');
  await page.evaluate(() => { plumeLayerState.zones = false; setPlumeLayerVisibility('zones', false); });
  await canvas.click({ position: { x: box.width * 0.86, y: box.height * 0.84 } });
  await page.waitForTimeout(500);
  const relocatedValue = await page.locator('#plume-map-address-input').inputValue();
  const relocationDiagnostics = await page.evaluate(() => ({
    armed: plumeLocationChangeArmed,
    status: document.querySelector('#plume-map-address-status')?.textContent || '',
    map: document.querySelector('#plume-gis-map')?.getBoundingClientRect().toJSON(),
    canvas: document.querySelector('#plume-gis-map canvas')?.getBoundingClientRect().toJSON(),
    center: plumeMap?.getCenter?.(),
    marker: plumeSourceMarker?.getLngLat?.(),
  }));
  assert.notEqual(relocatedValue, beforeLocation, `explicit change workflow permits relocation (${JSON.stringify(relocationDiagnostics)})`);
  assert.equal(plumeRuns.length, 1, 'relocation does not automatically replace the modeled result');

  console.log(JSON.stringify({ pass: true, baseUrl, viewports: [1440, 768, 390], plumeRuns: plumeRuns.length, labels: 'contained / deduplicated / toggle-clean' }, null, 2));
} finally {
  await browser.close();
}
