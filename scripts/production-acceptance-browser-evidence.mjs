import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

// This acceptance flow creates the incident through the visible UI. It does
// not seed a completed incident, plume record, chemical selection, or map.
const origin = process.env.EMERGENZ_SMOKE_ORIGIN || 'http://127.0.0.1:4178';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
await mkdir('artifacts/production-acceptance', { recursive: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(String(error)));

try {
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });

  await page.locator('.app-primary-nav [data-view="incident"]').click();
  await page.locator('[data-incident-command-action="start"]').click();
  await page.locator('.incident-command-operational-details').click();
  await page.locator('#ic-edit-scene-btn').click();
  await page.locator('#incidentName').fill('QA production plume persistence');
  await page.locator('#save-incident-brief-btn').click();

  await page.locator('.app-primary-nav [data-view="lookup"]').click();
  await page.locator('#chemical-search').fill('ammonia');
  await page.waitForTimeout(500);
  await page.locator('#chemical-search-suggestions [role="option"] button').first().click();
  await page.locator('#open-plume-btn').click();
  await page.locator('#plume-map-address-input').fill('33.1649, -86.7900');
  await page.locator('#plume-map-address-form button[type="submit"]').click();
  await page.waitForFunction(() => /Location and weather updated|Live weather unavailable/.test(document.querySelector('#plume-live-status')?.textContent || ''), null, { timeout: 30000 });

  await page.locator('#plume-release-quantity').fill('10');
  await page.locator('#plume-release-unit').selectOption('lb-sec');
  await page.locator('#plume-release-duration').fill('10');
  await page.locator('details[aria-label="Editable container planning profile"]').click();
  await page.locator('#container-release-phase').selectOption({ label: 'Gas / vapor' });
  const runResponse = page.waitForResponse((response) => /\/api\/plume\/run(?:\?|$)/.test(response.url()), { timeout: 30000 });
  await page.locator('#plot-plume-btn').click();
  assert.equal((await runResponse).status(), 200);
  await page.waitForFunction(() => document.querySelector('#plume-result-summary')?.textContent?.includes('Planning plume plotted'), null, { timeout: 30000 });
  await page.screenshot({ path: 'artifacts/production-acceptance/plume-toolbar-desktop.png', fullPage: true });

  const incidentId = await page.evaluate(() => window.HazMatIQ.reportsApi.getActiveIncidentId());
  const savedAfterPlot = await page.evaluate((id) => window.HazMatIQ.reportsApi.getIncidentById(id), incidentId);
  assert.ok(savedAfterPlot?.plumeModelResults, 'the normal plot workflow must persist a plume result');
  assert.equal(savedAfterPlot.plumeModelResults.incidentId, incidentId);

  await page.locator('.app-primary-nav [data-view="incident"]').click();
  await page.waitForFunction(() => document.querySelector('#ic-plume-status')?.textContent === 'PLOTTED', null, { timeout: 30000 });
  assert.ok(await page.locator('#ic-plume-preview-map canvas').count(), 'Command must hydrate the interactive plume map');
  await page.screenshot({ path: 'artifacts/production-acceptance/command-dashboard-plume.png', fullPage: true });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.app-primary-nav [data-view="incident"]').click();
  await page.waitForFunction(() => document.querySelector('#ic-plume-status')?.textContent === 'PLOTTED', null, { timeout: 30000 });
  assert.ok(await page.locator('#ic-plume-preview-map canvas').count(), 'Command must rehydrate the plume after refresh');

  await page.evaluate(() => window.HazMatIQ.showView('guided-response', { skipGuidedResolution: true }));
  await page.locator('#guided-response.view.active').waitFor();
  await page.screenshot({ path: 'artifacts/production-acceptance/guided-response-desktop.png', fullPage: true });

  await page.evaluate((id) => {
    window.HazMatIQ.showView('report', { sourcePage: 'acceptance', incidentId: id });
    void window.HazMatIQ.reportsApi.openIncidentIcsForm(id, '201');
  }, incidentId);
  await page.locator('#ics-form-editor').waitFor({ state: 'visible' });
  for (const [id, label] of [['201', 'ICS 201'], ['208HM', 'ICS 208HM'], ['215', 'ICS 215'], ['215A', 'ICS 215A']]) {
    if (id !== '201') await page.evaluate(({ incidentId, formId }) => void window.HazMatIQ.reportsApi.openIncidentIcsForm(incidentId, formId), { incidentId, formId: id });
    await page.locator('#ics-form-fields .ics-form-field').first().waitFor({ state: 'attached' });
    await page.screenshot({ path: `artifacts/production-acceptance/ics-${id}-desktop.png`, fullPage: true });
    const pdfResponse = page.waitForResponse((response) => response.url().endsWith(`/api/ics-forms/${id}/pdf`) && response.request().method() === 'POST', { timeout: 30000 });
    await page.locator('#download-ics-form-btn').click();
    const response = await pdfResponse;
    assert.equal(response.status(), 200, `ICS ${id} PDF must export`);
    // The click above verifies the real in-app export path. Capture a second
    // deterministic copy from the same saved incident after resolving the
    // IndexedDB map snapshot that the UI passes to that endpoint.
    const record = await page.evaluate(async (incidentId) => {
      const incident = window.HazMatIQ.reportsApi.getIncidentById(incidentId);
      const ref = incident?.incidentMapImageRef || incident?.plumeMapImageRef;
      if (!ref) return incident;
      const imageData = await new Promise((resolve) => {
        const request = indexedDB.open('hazmatiq_incident_snapshots');
        request.onsuccess = () => {
          const db = request.result;
          const get = db.transaction('map_snapshots', 'readonly').objectStore('map_snapshots').get(`default-org:anonymous:${ref}`);
          get.onsuccess = () => { db.close(); resolve(get.result?.imageData || ''); };
          get.onerror = () => { db.close(); resolve(''); };
        };
        request.onerror = () => resolve('');
      });
      return imageData ? { ...incident, incidentMapImage: imageData, plumeMapImage: imageData } : incident;
    }, incidentId);
    const evidenceResponse = await page.request.post(`${origin}/api/ics-forms/${id}/pdf`, { data: record });
    assert.equal(evidenceResponse.status(), 200, `ICS ${id} evidence PDF must export`);
    await writeFile(`artifacts/production-acceptance/ics-${id}.pdf`, await evidenceResponse.body());
    await page.locator('#back-from-ics-form-btn').click();
    if (id !== '215A') await page.locator('#ics-form-editor').waitFor({ state: 'hidden' });
  }

  // Reuse the same incident in a narrow viewport so mobile evidence exercises
  // hydration and normal navigation rather than an injected UI state.
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction((id) => Boolean(window.HazMatIQ?.reportsApi?.getIncidentById(id)?.plumeModelResults), incidentId, { timeout: 30000 });
  await page.evaluate((id) => window.HazMatIQ.showView('incident', { incidentId: id }), incidentId);
  await page.waitForFunction(() => document.querySelector('#ic-plume-status')?.textContent === 'PLOTTED', null, { timeout: 30000 });
  await page.screenshot({ path: 'artifacts/production-acceptance/command-dashboard-plume-mobile.png', fullPage: true });
  await page.evaluate(() => window.HazMatIQ.showView('guided-response', { skipGuidedResolution: true }));
  await page.locator('#guided-response.view.active').waitFor();
  await page.screenshot({ path: 'artifacts/production-acceptance/guided-response-mobile.png', fullPage: true });
  await page.locator('.app-primary-nav [data-view="plume"]').click();
  await page.locator('#plume.view.active').waitFor();
  await page.locator('.plume-v2-map-controls').waitFor();
  await page.screenshot({ path: 'artifacts/production-acceptance/plume-toolbar-mobile.png', fullPage: true });
  for (const id of ['201', '208HM', '215', '215A']) {
    await page.evaluate(({ incidentId, formId }) => {
      window.HazMatIQ.showView('report', { sourcePage: 'acceptance-mobile', incidentId });
      void window.HazMatIQ.reportsApi.openIncidentIcsForm(incidentId, formId);
    }, { incidentId, formId: id });
    await page.locator('#ics-form-fields .ics-form-field').first().waitFor({ state: 'attached' });
    await page.screenshot({ path: `artifacts/production-acceptance/ics-${id}-mobile.png`, fullPage: true });
  }

  assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`);
  console.log(JSON.stringify({ pass: true, incidentId, artifacts: 'artifacts/production-acceptance' }, null, 2));
} finally {
  await browser.close();
}
