import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const url = process.env.EMERGENZ_QA_BASE_URL || 'http://127.0.0.1:4178';
const launchOptions = { headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) };
const browser = await chromium.launch(launchOptions);
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript(() => {
      if (localStorage.getItem('qa.recovery.seeded')) return;
      const scope = 'default-org:anonymous';
      const incidents = Array.from({ length: 8 }, (_, i) => ({
        incidentId: `qa-recovery-${i}`, incidentName: `QA Local Recovery ${i + 1}`, status: 'Completed',
        startedAt: '2026-12-10T00:00:00Z', completedAt: '2026-12-10T01:00:00Z',
      }));
      localStorage.setItem(`hazmatiq_incidents.v3:${scope}`, JSON.stringify(incidents));
      localStorage.setItem(`emergenz.incident-outbox.v3:${scope}`, JSON.stringify({
        pending: {}, versions: {}, resolved: {}, blocked: Object.fromEntries(incidents.map(incident => [incident.incidentId, {
          reason: 'not-authorized', recoverySaved: true, server: { incidentId: incident.incidentId, status: 'Unavailable' },
        }])),
      }));
      localStorage.setItem(`emergenz.incident-recovery.v1:${scope}`, JSON.stringify(Object.fromEntries(incidents.map(incident => [incident.incidentId, { incident, reason: 'not-authorized' }]))));
      localStorage.setItem('qa.recovery.seeded', 'true');
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.EMERGENZBlockedIncidentCount?.() === 8 && document.querySelector('#platform-recovery-records')?.textContent.includes('8 local recovery records'), undefined, { timeout: 30000 });
    assert.equal(await page.locator('.em-platform-warning').isVisible(), false);
    assert.equal(await page.getByRole('button', { name: /Review 8 sync conflicts/ }).count(), 0);
    await page.evaluate(() => window.HazMatIQ.showView('settings'));
    const recoveryButton = page.locator('#platform-recovery-records');
    await recoveryButton.waitFor({ state: 'visible' });
    await recoveryButton.click();
    const dialog = page.getByRole('dialog').filter({ hasText: 'Local Incident Recovery' });
    await dialog.waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Download Local Copy' }).count(), 8);
    assert.equal(await dialog.getByRole('button', { name: 'Use Server Copy' }).count(), 0);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.EMERGENZBlockedIncidentCount?.() === 8 && document.querySelector('#platform-recovery-records')?.textContent.includes('8 local recovery records'));
    assert.equal(await page.locator('.em-platform-warning').isVisible(), false);
    const retained = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('emergenz.incident-recovery.v1:default-org:anonymous'))).length);
    assert.equal(retained, 8);
    assert.deepEqual(errors, []);
    console.log(`${viewport.width}x${viewport.height}: clean home, 8 protected recovery records, export actions, reload persistence passed`);
    await context.close();
  }
} finally { await browser.close(); }
