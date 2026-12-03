import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

// Browser-only incident data: never create or modify records on the server.
const baseUrl = process.env.ICS_BASE_URL || 'http://127.0.0.1:3000/';
const browser = await chromium.launch();
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 } });
    const page = await context.newPage();
    await page.route('**/api/incidents**', (route) => route.fulfill({ json: { incidents: [] } }));
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      const incident = { incidentId: 'ics-browser-regression', incidentName: 'ICS browser regression', status: 'Active' };
      writeIncidents([incident]);
      localStorage.setItem(activeIncidentIdStorageKey, incident.incidentId);
      window.HazMatIQ.activatePage('incident');
      window.HazMatIQ.refreshIncidentCommand();
      window.HazMatIQ.commandWorksheet.switchTab('worksheet');
    });
    await page.waitForTimeout(200);
    const geometry = await page.evaluate(() => {
      const rect = (element) => {
        const box = element.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height };
      };
      const root = document.querySelector('.worksheet-org-chart');
      return {
        chart: rect(root),
        command: rect(root.querySelector('[data-role-id="incident-command"]')),
        staff: [...root.querySelectorAll('.worksheet-command-staff .worksheet-role')].map(rect),
        chiefs: [...root.querySelectorAll('.worksheet-section-chiefs .worksheet-role-primary')].map(rect),
        paths: [...root.querySelectorAll('.worksheet-org-connector')].map((path) => path.getAttribute('d')),
      };
    });
    const center = geometry.command.x + geometry.command.width / 2;
    const same = (a, b) => assert.ok(Math.abs(a - b) < 1, `${a} should match ${b}`);
    same(center, geometry.chart.x + geometry.chart.width / 2);
    for (const card of [...geometry.staff, ...geometry.chiefs]) {
      same(card.width, geometry.command.width);
      same(card.height, geometry.command.height);
    }
    for (const [index, card] of geometry.staff.entries()) {
      same(card.x - center, 24);
      assert.ok(card.y > geometry.command.y + geometry.command.height);
      const coordinates = geometry.paths[index + 1].match(/-?\d+(?:\.\d+)?/g).map(Number);
      same(coordinates[0], center - geometry.chart.x);
      same(coordinates[1], card.y + card.height / 2 - geometry.chart.y);
      same(coordinates[2], card.x - geometry.chart.x);
    }
    geometry.chiefs.forEach((card) => same(card.y, geometry.chiefs[0].y));
    if (width === 390) {
      const scrolling = await page.evaluate(() => {
        const scroller = document.querySelector('.worksheet-org-scroll');
        scroller.scrollLeft = (scroller.scrollWidth - scroller.clientWidth) / 2;
        const command = scroller.querySelector('[data-role-id="incident-command"]').getBoundingClientRect();
        const viewport = scroller.getBoundingClientRect();
        return {
          overflow: getComputedStyle(scroller).overflowX,
          scrollLeft: scroller.scrollLeft,
          commandVisible: command.left >= viewport.left && command.right <= viewport.right,
          pageWidth: document.documentElement.scrollWidth,
        };
      });
      assert.equal(scrolling.overflow, 'auto');
      assert.ok(scrolling.scrollLeft > 0);
      assert.ok(scrolling.commandVisible);
      assert.ok(scrolling.pageWidth <= width, 'Chart must not stretch the page');
    }
    const commandCard = page.locator('[data-role-id="incident-command"]');
    assert.equal(await commandCard.locator('input').inputValue(), '');
    assert.match(await commandCard.innerText(), /Incident Command \/ Unified Command/);
    // Both command modes use the requested combined title and shared control.
    await page.evaluate(() => {
      window.HazMatIQ.updateIncidentField('commandStructure', 'Unified Command');
      window.HazMatIQ.commandWorksheet.render();
    });
    await page.waitForTimeout(150);
    assert.match(await commandCard.innerText(), /Incident Command \/ Unified Command/);
    const buttons = page.locator('.worksheet-org-add');
    assert.equal(await buttons.count(), 4);
    for (let index = 0; index < 4; index += 1) {
      await buttons.nth(index).click();
      const dialog = page.locator('.incident-organization-assignment-dialog[open]');
      for (const label of ['Position', 'Personnel', 'Location']) assert.equal(await dialog.getByLabel(label, { exact: true }).count(), 1);
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    }
    await buttons.nth(1).click();
    const dialog = page.locator('.incident-organization-assignment-dialog[open]');
    await dialog.getByLabel('Position', { exact: true }).fill('Situation Unit Test');
    await dialog.getByLabel('Personnel', { exact: true }).fill('Review Team');
    await dialog.getByLabel('Location', { exact: true }).fill('Planning desk');
    await dialog.getByRole('button', { name: 'Save Assignment', exact: true }).click();
    await page.waitForTimeout(200);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      window.HazMatIQ.activatePage('incident');
      window.HazMatIQ.refreshIncidentCommand();
      window.HazMatIQ.commandWorksheet.switchTab('worksheet');
    });
    await page.waitForTimeout(200);
    const assignment = page.locator('.worksheet-role-assignment').filter({ hasText: 'Situation Unit Test' });
    assert.equal(await assignment.count(), 1);
    assert.equal(await assignment.getAttribute('data-parent-role-id'), 'planning-chief');
    assert.match(await assignment.innerText(), /Review Team.*Planning desk/);
    const screenshot = `/tmp/ics-chart-${width}.png`;
    await page.locator('.worksheet-command-organization').screenshot({ path: screenshot });
    console.log(JSON.stringify({ width, command: geometry.command, staffWidth: geometry.staff[0].width, assignmentPersistedUnder: 'planning-chief', screenshot }));
    await context.close();
  }
} finally {
  await browser.close();
}
