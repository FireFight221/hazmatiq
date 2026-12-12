import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseUrl = process.env.INCIDENT_COMMAND_BROWSER_BASE_URL || 'http://127.0.0.1:3312/';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(String(error)));

const waitFor = (locator, state = 'visible') => locator.waitFor({ state, timeout: 30000 });

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });

  await page.locator('#overview-start-incident-btn').click();
  await waitFor(page.locator('#incident-command-active'));
  assert.equal(await page.locator('#incident-command-empty').isVisible(), false, 'new incident opens the active Command workspace');
  assert.equal(await page.locator('#ic-hero-status-label').textContent(), 'INCIDENT ACTIVE', 'active status reflects the saved incident lifecycle');
  assert.equal(await page.locator('#command-overview-tab').getAttribute('aria-selected'), 'true', 'Command Overview is the immediate workspace');
  assert.equal(await page.locator('#incidentName').inputValue(), 'New Incident', 'incident name is immediately visible');
  assert.ok(await page.locator('#incident-address-input').isVisible(), 'location field is immediately visible');
  assert.ok(await page.locator('#incident-product').isVisible(), 'chemical field is immediately visible');
  assert.ok(await page.locator('#incident-facility-name').isVisible(), 'facility field is immediately visible');
  assert.equal(await page.locator('.incident-join-panel').count(), 0, 'oversized embedded join panel is removed');
  assert.equal(await page.locator('#overview-join-request-form').isVisible(), false, 'join form stays hidden until an eligible incident is intentionally selected');
  assert.equal(await page.locator('#incident-manage-personnel-btn').isVisible(), false, 'personnel control is hidden until commander authorization is confirmed');

  for (const viewport of [{ width: 1440, height: 1000 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(180);
    const metrics = await page.evaluate(() => ({
      viewport: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      commandWidth: document.querySelector('#incident-command-active')?.getBoundingClientRect().width || 0,
    }));
    assert.ok(metrics.documentWidth <= viewport.width + 2, `Command layout does not overflow at ${viewport.width}px`);
    assert.ok(metrics.commandWidth > 0, `Command workspace remains rendered at ${viewport.width}px`);
  }

  await page.evaluate(() => { completeActiveIncident(); showView('incident', { sourcePage: 'browser-lifecycle-check' }); });
  await waitFor(page.locator('#incident-command-empty'));
  assert.equal(await page.locator('#ic-hero-status-label').textContent(), 'NO ACTIVE INCIDENT', 'closing the incident clears the active indicator');
  assert.equal(await page.locator('#incident-command-active').isVisible(), false, 'closed incident does not remain in the active workspace');
  assert.deepEqual(pageErrors, [], `Browser page errors: ${pageErrors.join('; ')}`);
  console.log(JSON.stringify({ pass: true, baseUrl, viewports: [1440, 768, 390], lifecycle: 'active -> closed', joinPanel: 'removed' }, null, 2));
} finally {
  await browser.close();
}
