import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const base = process.env.BRANDING_BASE_URL || 'http://127.0.0.1:3000/';
const browser = await chromium.launch();
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 } });
    const page = await context.newPage();
    const network = await context.newCDPSession(page);
    await network.send('Network.enable');
    await network.send('Network.setCacheDisabled', { cacheDisabled: true });
    await page.route('**/api/incidents**', (route) => route.fulfill({ json: { incidents: [] } }));
    await page.goto(base, { waitUntil: 'load' });
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) await new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    });
    const inspect = async () => {
      const result = await page.evaluate(async () => {
        const logos = [...document.querySelectorAll('.brand img')];
        await Promise.all(logos.map((image) => image.decode()));
        const icons = [...document.querySelectorAll('.app-nav-icon svg, .overview-promo-box svg')];
        const cards = [...document.querySelectorAll('.overview-action-btn')];
        for (const card of cards) {
          const background = getComputedStyle(card, '::before').backgroundImage;
          const image = new Image();
          image.src = background.match(/url\("?([^"\)]+)/)[1];
          await image.decode();
        }
        const status = document.querySelector('.notification-system');
        const homeStatus = document.querySelector('.home-status-bar');
        return {
          logos: logos.map((image) => image.naturalWidth),
          icons: icons.map((svg) => svg.getBBox().width),
          statusInsideHome: homeStatus.contains(status),
          statusWidth: status.getBoundingClientRect().width,
          homeStatusWidth: homeStatus.getBoundingClientRect().width,
        };
      });
      assert.equal(result.logos.length, 2);
      assert.ok(result.logos.every((size) => size > 0));
      assert.equal(result.icons.length, 10);
      assert.ok(result.icons.every((size) => size > 0));
      assert.ok(result.statusInsideHome);
      assert.ok(result.statusWidth < result.homeStatusWidth);
    };
    await inspect();
    // Reproduce the tunnel failure: HTTP 200 HTML stored at image/sprite URLs.
    const damaged = await page.evaluate(async () => {
      const name = (await caches.keys()).find((key) => key.startsWith('emergenz-shell-'));
      const cache = await caches.open(name);
      const paths = ['/assets/emergenz-compass-tight.png?v=1', '/assets/emergenz-wordmark-tight.png?v=1', '/assets/page-nav-icons.svg', '/assets/monitor-device.svg?gold=1', '/assets/home-action-incident-v2.png?v=1', '/assets/home-action-planning-v2.png?v=3', '/assets/home-action-reports-v2.png?v=3'];
      for (const path of paths) await cache.put(path, new Response('Codespaces sign in', { headers: { 'Content-Type': 'text/html' } }));
      return { name, paths };
    });
    await page.reload({ waitUntil: 'load' });
    await inspect();
    const repairedTypes = await page.evaluate(async ({ name, paths }) => {
      const cache = await caches.open(name);
      return Promise.all(paths.map(async (path) => (await cache.match(path))?.headers.get('Content-Type')));
    }, damaged);
    assert.ok(repairedTypes.every((type) => type?.startsWith('image/')), JSON.stringify(repairedTypes));
    for (const view of ['incident', 'lookup', 'plume', 'map', 'monitor', 'weather', 'report', 'settings', 'overview']) {
      await page.locator(`.app-nav-item[data-view="${view}"]`).click();
      assert.equal(await page.locator(`.app-nav-item[data-view="${view}"]`).getAttribute('aria-current'), 'page');
    }
    await context.setOffline(true);
    await page.reload({ waitUntil: 'load' });
    await inspect();
    await page.screenshot({ path: `/tmp/emergenz-branding-${width}.png`, fullPage: true });
    console.log(JSON.stringify({ width, logo: 'visible', navigationIcons: 9, cards: 3, repairedAssets: repairedTypes.length, offlineReload: 'passed' }));
    await context.close();
  }
} finally {
  await browser.close();
}
