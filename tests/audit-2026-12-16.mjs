import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';

const tmp = createServer().listen(0, '127.0.0.1');
await once(tmp, 'listening');
const port = tmp.address().port;
tmp.close();
await once(tmp, 'close');

const root = 'http://127.0.0.1:' + port;
const app = spawn(process.execPath, ['server.mjs'], {
  windowsHide: true,
  stdio: 'inherit',
  env: {
    ...process.env,
    NET_SCOPE_MODE: 'public',
    GEO_MONITOR: '0',
    ANALYTICS_UPDATE: '0',
    WARM_REPORTS: '0',
    BIND_HOST: '127.0.0.1',
    PORT: String(port),
  },
});

let browser;
try {
  for (let i = 0; i < 60; i++) {
    if (await fetch(root + '/readyz').then((r) => r.ok).catch(() => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  // 1. Server-level checks: ?lang=en 301 redirect, EN Link preload, SSR stats HTML, OG/Twitter tags, social.png
  {
    const redir = await fetch(root + '/speed?lang=en&ref=test', { redirect: 'manual' });
    assert.equal(redir.status, 301, 'Legacy ?lang=en must 301 redirect');
    assert.equal(redir.headers.get('location'), '/en/speed?ref=test');

    const enHome = await fetch(root + '/en', { headers: { Accept: 'text/html' } });
    assert.equal(enHome.status, 200);
    assert.match(enHome.headers.get('link') || '', /<\/api\/identity>;\s*rel=preload/);
    const enHomeHtml = await enHome.text();
    assert.ok(enHomeHtml.includes('"@type":"WebSite"'), '/en must include WebSite JSON-LD');

    for (const p of ['/stats/ukraine', '/en/stats/ukraine']) {
      const res = await fetch(root + p, { headers: { Accept: 'text/html' } });
      assert.equal(res.status, 200, p);
      const html = await res.text();
      assert.ok(html.includes('<tbody><tr'), `${p} initial HTML must render real stats rows`);
      assert.ok(html.includes('/analytics/speed.json'), `${p} must preload speed.json`);
    }

    for (const p of ['/about', '/guide', '/en/about', '/en/guide', '/privacy', '/terms', '/en/privacy', '/en/terms']) {
      const res = await fetch(root + p, { headers: { Accept: 'text/html' } });
      assert.equal(res.status, 200, p);
      const html = await res.text();
      for (const tag of ['og:title', 'og:description', 'og:url', 'og:locale', 'twitter:card']) {
        assert.ok(html.includes(tag), `${p} missing ${tag}`);
      }
      if (p.includes('privacy') || p.includes('terms')) {
        assert.ok(html.includes('rel="icon"'), `${p} missing favicon link`);
      }
    }

    const social = await fetch(root + '/social.png');
    assert.equal(social.status, 200);
    assert.match(social.headers.get('content-type') || '', /image\/png/);
  }
  console.log('1. Server redirects, preloads, SSR stats, OG/Twitter metadata & social.png passed');

  browser = await chromium.launch(process.platform === 'win32' ? { channel: 'chrome' } : {});

  // 2. Lazy /api/identity on /calc/subnet + zero overflow across narrow widths + unique H1
  {
    const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
    let identityCalls = 0;
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/identity') identityCalls++;
      return url.origin === root ? route.continue() : route.abort();
    });

    for (const [path, h1Re] of [
      ['/calc/subnet', /Калькулятор підмереж IPv4 і CIDR/],
      ['/calc/mac', /Виробник пристрою за MAC-адресою/],
      ['/calc/reference', /Довідник мережевих портів/],
    ]) {
      await page.goto(root + path, { waitUntil: 'domcontentloaded' });
      const h1 = await page.locator('main h1').first().innerText();
      assert.match(h1, h1Re, path);
    }
    assert.equal(identityCalls, 0, 'Calculators must not eagerly call /api/identity');

    await page.goto(root + '/calc/subnet', { waitUntil: 'domcontentloaded' });
    for (const width of [320, 360, 390, 414, 768]) {
      await page.setViewportSize({ width, height: 700 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `/calc/subnet overflow ${overflow}px at ${width}px`);
    }
    await page.locator('.bin-copy:visible').waitFor();
    await page.close();
  }
  console.log('2. Lazy /api/identity, calculator unique H1s & zero overflow passed');

  // 3. Short-screen /speed budget visibility (320x568 & 320x640, UK & EN)
  {
    const page = await browser.newPage({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/identity') {
        return route.fulfill({ json: { scope: 'public', ip: '198.51.100.10', family: 4, isp: 'TestNet', asn: 64512, probes: { v4: null, v6: null }, privacy: { reasons: [] }, requestHeaders: {} } });
      }
      return url.origin === root ? route.continue() : route.abort();
    });

    for (const [path, h] of [['/speed', 568], ['/en/speed', 568], ['/en/speed', 640]]) {
      await page.setViewportSize({ width: 320, height: h });
      await page.goto(root + path, { waitUntil: 'load' });
      await page.locator('.meter-start:visible').waitFor({ timeout: 5000 });
      const limitBox = await page.locator('.meter-limit-top:visible').boundingBox();
      const tabbarBox = await page.locator('.mobile-tabbar:visible').boundingBox();
      assert.ok(limitBox, `${path} missing .meter-limit-top`);
      assert.ok(tabbarBox, `${path} missing .mobile-tabbar`);
      assert.ok(limitBox.y + limitBox.height <= tabbarBox.y, `${path} at 320x${h}: budget notice overlaps tabbar`);
    }
    await page.close();
  }
  console.log('3. Short-screen /speed budget visibility passed');

  // 4. Background monitor global bar + stop + mutual exclusion on /speed
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    let externalProbes = 0;
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== root) {
        externalProbes++;
        return route.fulfill({ status: 200, body: '' });
      }
      if (url.pathname === '/api/identity') {
        return route.fulfill({ json: { scope: 'public', ip: '198.51.100.10', family: 4, isp: 'TestNet', probes: { v4: null, v6: null }, privacy: { reasons: [] }, requestHeaders: {} } });
      }
      return route.continue();
    });

    await page.goto(root + '/monitor', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Почати моніторинг' }).click();
    await page.locator('.mobile-tabbar a[href="/speed"]').click();
    await page.locator('.monitor-live-bar').waitFor({ timeout: 3000 });

    // Mutual exclusion dialog when starting speed test while monitoring
    let confirmMsg = '';
    page.once('dialog', async (d) => {
      confirmMsg = d.message();
      await d.dismiss();
    });
    await page.locator('.meter-start').click();
    assert.match(confirmMsg, /фоновий моніторинг/i, 'Speed test must warn about active monitor');

    // Stop from global bar
    await page.locator('.monitor-live-bar button').click();
    await page.locator('.monitor-live-bar').waitFor({ state: 'hidden', timeout: 3000 });
    const countAfterStop = externalProbes;
    await page.waitForTimeout(1200);
    assert.equal(externalProbes, countAfterStop, 'Stopped monitor must not issue new probes');
    await page.close();
  }
  console.log('4. Background monitor global bar, mutual exclusion & clean stop passed');

  // 5. /outages focus, H2 hierarchy, reduced motion & Home Hide-IP + tabs + JSON-LD SPA unmount
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/identity') {
        return route.fulfill({ json: { scope: 'public', ip: '198.51.100.42', family: 4, isp: 'TestNet', probes: { v4: null, v6: null }, privacy: { reasons: [] }, requestHeaders: {} } });
      }
      return url.origin === root ? route.continue() : route.abort();
    });

    // Outages focus + H2
    await page.goto(root + '/outages', { waitUntil: 'domcontentloaded' });
    const secondTile = page.locator('.service-list button').nth(1);
    await secondTile.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.id === 'outage-detail-heading');
    const tag = await page.locator('#outage-detail-heading').evaluate((el) => el.tagName);
    assert.equal(tag, 'H2', 'Outage detail heading must be H2 (no H1->H3 skip)');
    await page.getByRole('button', { name: /До сервісів/ }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-pressed') === 'true');

    // Home Hide IP + Details tabs arrow keys + JSON-LD unmount on / -> /speed
    await page.goto(root + '/', { waitUntil: 'load' });
    await page.locator('#ns-home .ip', { hasText: '198.51.100.42' }).waitFor();
    await page.getByRole('button', { name: 'Приховати IP' }).click();
    assert.ok(!(await page.locator('#ns-home').innerText()).includes('198.51.100.42'), 'Hidden IP must not be visible anywhere in #ns-home');

    await page.locator('button[aria-controls="technical"]').click();
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'tab');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.activeElement?.id === 'tech-tab-privacy');

    const ldHome = await page.locator('script[type="application/ld+json"]').allInnerTexts();
    assert.ok(ldHome.some((t) => t.includes('"WebSite"')));

    await page.locator('#ns-home .action[href="/speed"]').click();
    await page.locator('.meter-start').waitFor();
    const ldSpeed = await page.locator('script[type="application/ld+json"]').allInnerTexts();
    assert.ok(!ldSpeed.some((t) => t.includes('"WebSite"')), 'WebSite JSON-LD must not linger on /speed');
    assert.ok(ldSpeed.some((t) => t.includes('"WebApplication"')));

    await context.close();
  }
  console.log('5. Outages focus/H2, Home Hide-IP, tabs keyboard & JSON-LD SPA unmount passed');
  console.log('ALL AUDIT REGRESSION CHECKS PASSED');
} finally {
  await browser?.close();
  app.kill();
}
