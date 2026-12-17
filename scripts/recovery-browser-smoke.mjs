import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const url = process.env.EMERGENZ_QA_BASE_URL || 'http://127.0.0.1:4178';
const launchOptions = { headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) };
const browser = await chromium.launch(launchOptions);
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, serviceWorkers: "block" });
    await context.addInitScript(() => {
      if (localStorage.getItem('qa.recovery.seeded')) return;
      const scope = 'default-org:anonymous';
      const incidents = Array.from({ length: 8 }, (_, i) => ({
        incidentId: `qa-recovery-${i}`, incidentName: `QA Local Recovery ${i + 1}`, status: 'Completed',
        startedAt: '2026-12-10T00:00:00Z', completedAt: '2026-12-10T01:00:00Z',
      }));
      localStorage.setItem(`hazmatiq_incidents.v3:${scope}`, JSON.stringify([...incidents.slice(0, 7), { incidentId: "qa-unrelated", incidentName: "QA Unrelated", status: "Completed" }]));
      localStorage.setItem(`emergenz.incident-outbox.v3:${scope}`, JSON.stringify({
        pending: {}, versions: {}, resolved: {}, blocked: Object.fromEntries(incidents.map(incident => [incident.incidentId, {
          reason: 'not-authorized', recoverySaved: true, server: { incidentId: incident.incidentId, status: 'Unavailable' },
        }])),
      }));
      localStorage.setItem(`emergenz.incident-recovery.v1:${scope}`, JSON.stringify(Object.fromEntries(incidents.slice(0, 7).map(incident => [incident.incidentId, { incident, reason: 'not-authorized' }]))));
      localStorage.setItem('qa.recovery.seeded', 'true');
    });
    const incidentMutations = [];
    await context.route(/\/api\/incidents(?:\?.*)?$/, async route => {
      if (route.request().method() !== 'GET') {
        incidentMutations.push(route.request().method());
        return route.fulfill({ status: 500, json: { error: 'Unexpected incident mutation in cleanup test' } });
      }
      return route.fulfill({ json: { incidents: [{ incidentId: "qa-unrelated", incidentName: "QA Unrelated", status: "Completed", _syncRevision: 1 }], deletedIds: [] } });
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
    assert.equal(await dialog.getByText(/No incident content is available/).count(), 1);
    assert.equal(await dialog.getByRole('button', { name: 'Use Server Copy' }).count(), 0);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.EMERGENZBlockedIncidentCount?.() === 8 && document.querySelector('#platform-recovery-records')?.textContent.includes('8 local recovery records'));
    assert.equal(await page.locator('.em-platform-warning').isVisible(), false);
    const retained = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('emergenz.incident-recovery.v1:default-org:anonymous'))).length);
    assert.equal(retained, 7);
    await page.evaluate(() => window.HazMatIQ.showView('settings'));
    await recoveryButton.click();
    await dialog.waitFor();
    // Cancellation must leave all eight records intact.
    page.once('dialog', prompt => prompt.dismiss());
    await dialog.getByRole('button', { name: 'Remove 8 local recovery records' }).click();
    assert.equal(await page.evaluate(() => window.EMERGENZBlockedIncidentCount()), 8);
    // Wait for any initial server hydration before applying a destructive local action.
    await page.waitForTimeout(1000);
    page.once('dialog', prompt => prompt.accept());
    await dialog.getByRole('button', { name: 'Remove 8 local recovery records' }).click();
    await page.waitForFunction(() => window.EMERGENZBlockedIncidentCount?.() === 0);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.EMERGENZBlockedIncidentCount?.() === 0 && document.querySelector('#platform-recovery-records')?.hidden);
    const remaining = await page.evaluate(() => ({
      recoveries: Object.keys(JSON.parse(localStorage.getItem('emergenz.incident-recovery.v1:default-org:anonymous'))),
      incidents: JSON.parse(localStorage.getItem('hazmatiq_incidents.v3:default-org:anonymous')).map(item => item.incidentId),
      blocked: Object.keys(JSON.parse(localStorage.getItem('emergenz.incident-outbox.v3:default-org:anonymous')).blocked),
    }));
    assert.deepEqual(remaining.recoveries, []);
    assert.deepEqual(remaining.blocked, []);
    assert.ok(remaining.incidents.includes('qa-unrelated'));
    assert.ok(!remaining.incidents.some(id => id.startsWith('qa-recovery-')));
    assert.deepEqual(incidentMutations, []);
    assert.deepEqual(errors, []);
    console.log(`${viewport.width}x${viewport.height}: clean home, 8 protected recovery records, export, orphan detection, cancel, cleanup and reload persistence passed`);
    await context.close();
  }
} finally { await browser.close(); }
