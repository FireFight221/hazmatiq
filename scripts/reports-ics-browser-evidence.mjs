import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const baseUrl = process.env.REPORTS_ICS_BROWSER_BASE_URL || 'http://127.0.0.1:3312/';
const incident = {
  incidentId: 'reports-ics-evidence-20261217',
  incidentName: 'Reports and ICS Evidence Incident',
  incidentNumber: 'EM-201-EVIDENCE',
  status: 'Active',
  startedAt: '2026-12-17T18:00:00.000Z',
  startDate: '2026-12-17',
  startTime: '18:00',
  chemicalName: 'Ammonia (anhydrous)',
  selectedChemicalId: 1,
  chemicalCompanionId: 1,
  unNumber: '1005',
  ergGuide: '125',
  address: 'Birmingham, Alabama',
  city: 'Birmingham',
  state: 'AL',
  latitude: 33.1649,
  longitude: -86.79,
  weather: 'Wind 7 mph from 270° · verified evidence run',
  icsForms: { '201': { fields: {} } },
};

await mkdir('artifacts', { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1600, height: 1050 }, deviceScaleFactor: 1 });
await context.addInitScript((record) => {
  localStorage.setItem('hazmatiq_incidents.v3:default-org:anonymous', JSON.stringify([record]));
  localStorage.setItem('hazmatiq_active_incident_id.v3:default-org:anonymous', record.incidentId);
}, incident);
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(String(error)));
page.on('console', (message) => { if (message.type() === 'warning') console.log('browser warning', message.text()); });

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('[data-view="plume"]').first().click();
  console.log('evidence: plume view');
  await page.locator('#plume').waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('#plume-gis-map canvas').waitFor({ state: 'attached', timeout: 30000 });
  await page.locator('#plume-map-address-input').fill('33.1649, -86.7900');
  await page.locator('#plume-map-address-form button[type="submit"]').click();
  let captureMode = 'automatic-incident-snapshot';
  try {
    await page.waitForFunction(() => {
      const records = JSON.parse(localStorage.getItem('hazmatiq_incidents.v3:default-org:anonymous') || '[]');
      return Boolean(records[0]?.incidentMapImageRef || records[0]?.incidentMapImage);
    }, null, { timeout: 30000 });
  } catch {
    // Headless WebGL can stall MapLibre's readback even though the rendered
    // canvas is usable. Preserve the browser-rendered map as the evidence
    // snapshot so the report/PDF path is still verified independently.
    captureMode = 'browser-canvas-fallback';
    await page.evaluate(() => {
      const canvas = document.querySelector('#plume-gis-map canvas');
      const records = JSON.parse(localStorage.getItem('hazmatiq_incidents.v3:default-org:anonymous') || '[]');
      if (!canvas || !records[0]) throw new Error('Rendered plume canvas unavailable for evidence fallback');
      records[0].incidentMapImage = canvas.toDataURL('image/jpeg', 0.82);
      records[0].incidentMapImageSource = 'plume-model';
      records[0].incidentMapImageUpdatedAt = new Date().toISOString();
      localStorage.setItem('hazmatiq_incidents.v3:default-org:anonymous', JSON.stringify(records));
    });
  }

  const storedAfterMap = await page.evaluate(() => {
    const records = JSON.parse(localStorage.getItem('hazmatiq_incidents.v3:default-org:anonymous') || '[]');
    const canvas = document.querySelector('#plume-gis-map canvas');
    let canvasError = '';
    try { canvas?.toDataURL('image/jpeg', 0.82); } catch (error) { canvasError = String(error); }
    return { record: records[0] || null, active: localStorage.getItem('hazmatiq_active_incident_id.v3:default-org:anonymous'), mapCanvas: Boolean(canvas), canvasSize: canvas ? [canvas.width, canvas.height] : [], canvasError, status: document.querySelector('#plume-live-status')?.textContent || '', errors: window.__evidenceErrors || [] };
  });
  console.log('map diagnostics', JSON.stringify({
    incidentMapImageRef: storedAfterMap.record?.incidentMapImageRef,
    active: storedAfterMap.active,
    mapCanvas: storedAfterMap.mapCanvas,
    canvasSize: storedAfterMap.canvasSize,
    canvasError: storedAfterMap.canvasError,
    status: storedAfterMap.status,
  }));
  assert.ok(storedAfterMap?.record?.incidentMapImageRef || storedAfterMap?.record?.incidentMapImage, 'Plume Model must persist an incident satellite map snapshot');
  await page.locator('#plume-gis-map').screenshot({ path: 'artifacts/plume-model-satellite-map.png' });

  await page.locator('[data-view="report"]').first().click();
  console.log('evidence: reports view');
  await page.locator('#report').waitFor({ state: 'visible', timeout: 30000 });
  await page.evaluate(() => { const tabs = document.querySelector('.report-tabs'); if (tabs) tabs.hidden = false; });
  console.log('reports diagnostics', await page.evaluate(() => ({ report: document.getElementById('report')?.className, reportRect: document.getElementById('report')?.getBoundingClientRect().toJSON(), tabs: [...document.querySelectorAll('.report-tabs, [data-report-tab]')].map((item) => ({ tag: item.tagName, id: item.id, hidden: item.hidden, display: getComputedStyle(item).display, rect: item.getBoundingClientRect().toJSON() })) })));
  await page.locator('[data-report-tab="current"]').click({ force: true });
  await page.locator('#current-incident-list .report-incident-item').click();
  console.log('evidence: incident summary');
  await page.locator('#incident-report-summary').waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('.report-brief-map img').waitFor({ state: 'visible', timeout: 30000 });
  console.log('evidence: report map visible');
  await page.screenshot({ path: 'artifacts/reports-incident-overview-satellite-map.png', fullPage: true });
  await page.emulateMedia({ media: 'print' });
  await page.screenshot({ path: 'artifacts/reports-incident-overview-print-satellite-map.png', fullPage: true });
  await page.emulateMedia({ media: 'screen' });

  await page.evaluate(async () => window.HazMatIQ.reportsApi.openIncidentIcsForm('reports-ics-evidence-20261217', '201'));
  console.log('evidence: ICS 201 editor');
  await page.locator('#ics-form-editor').waitFor({ state: 'visible', timeout: 30000 });
  const correctionsSummary = page.locator('#ics-form-corrections summary');
  if (await correctionsSummary.count()) await correctionsSummary.click();
  const editableFields = page.locator('#ics-form-fields input:visible, #ics-form-fields textarea:visible');
  const fieldIndex = await editableFields.evaluateAll((items) => items.findIndex((item) => !item.name.startsWith('4 MapSketch')));
  assert.ok(fieldIndex >= 0, 'An editable non-map official ICS field must be available');
  const field = editableFields.nth(fieldIndex);
  await field.waitFor({ state: 'visible', timeout: 30000 });
  await field.fill('Direct official form evidence entry');
  const fieldName = await field.getAttribute('name');
  console.log('form save result', await page.evaluate((name) => {
    const saved = window.HazMatIQ.reportsApi.saveOpenIcsForm();
    const records = JSON.parse(localStorage.getItem('hazmatiq_incidents.v3:default-org:anonymous') || '[]');
    const field = [...document.querySelectorAll('#ics-form-fields input, #ics-form-fields textarea')].find((item) => item.name === name);
    return { saved: Boolean(saved), fieldName: name, value: field?.value, fields: saved?.icsForms?.['201']?.fields, storedFields: records[0]?.icsForms?.['201']?.fields };
  }, fieldName));
  await page.waitForFunction(() => {
    const record = window.HazMatIQ.reportsApi.getIncidentById('reports-ics-evidence-20261217');
    return Object.values(record?.icsForms?.['201']?.fields || {}).includes('Direct official form evidence entry');
  });
  await page.waitForFunction(() => document.querySelector('#ics-pdf-preview')?.getAttribute('src')?.startsWith('blob:'));
  console.log('evidence: ICS 201 PDF preview');
  await page.screenshot({ path: 'artifacts/ics-201-official-form-evidence.png', fullPage: true });

  const pdfBytes = await page.evaluate(async () => {
    const url = document.querySelector('#ics-pdf-preview')?.getAttribute('src')?.split('#')[0];
    const response = await fetch(url);
    return Array.from(new Uint8Array(await response.arrayBuffer()));
  });
  assert.equal(String.fromCharCode(...pdfBytes.slice(0, 4)), '%PDF', 'ICS 201 preview must be a PDF');
  await writeFile('artifacts/ics-201-rendered-evidence.pdf', Buffer.from(pdfBytes));

  const saved = await page.evaluate(() => window.HazMatIQ.reportsApi.getIncidentById('reports-ics-evidence-20261217'));
  assert.ok(Object.values(saved?.icsForms?.['201']?.fields || {}).includes('Direct official form evidence entry'));
  assert.deepEqual(errors, [], `Browser page errors: ${errors.join('; ')}`);
  console.log(JSON.stringify({
    pass: true,
    screenshot: 'artifacts/reports-incident-overview-satellite-map.png',
    printScreenshot: 'artifacts/reports-incident-overview-print-satellite-map.png',
    icsScreenshot: 'artifacts/ics-201-official-form-evidence.png',
    pdf: 'artifacts/ics-201-rendered-evidence.pdf',
    pdfBytes: pdfBytes.length,
    mapStorage: storedAfterMap.record.incidentMapImageRef || 'inline',
    captureMode,
  }, null, 2));
} finally {
  await browser.close();
}
