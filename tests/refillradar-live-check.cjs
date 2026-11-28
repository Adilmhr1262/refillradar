// Live-site check for RefillRadar on GitHub Pages (Playwright, headless Firefox).
// Verifies a fresh visitor starts empty, then exercises consumption, refill,
// prediction, persistence and offline use on the live site.
// Run: NODE_PATH=<test-tools node_modules> node tests/refillradar-live-check.cjs
// Exits non-zero if any check fails. Note: this VM's Firefox does not trust the
// GitHub Pages cert chain, so the check runs with ignoreHTTPSErrors; curl 200s
// were verified separately.
const { firefox } = require('playwright-core');

const LIVE = 'https://adilmhr1262.github.io/refillradar/';
let passed = 0, failed = 0;
const failures = [];
function check(name, ok, extra) {
  if (ok) { passed++; console.log('  PASS ' + name); }
  else { failed++; failures.push(name); console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await firefox.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const externalRequests = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('request', (r) => { if (!r.url().startsWith(LIVE)) externalRequests.push(r.url()); });
  try {
    await page.goto(LIVE, { waitUntil: 'load' });
    await page.waitForSelector('#dashboard-title');

    check('live: fresh visitor total 0', (await page.textContent('#stat-total')) === '0');
    check('live: fresh visitor empty state', await page.isVisible('#dash-empty'));

    // Create a supply live.
    await page.click('#dash-empty-add');
    await page.fill('#supply-name', 'Live Shampoo');
    await page.selectOption('#supply-category', 'Personal Care');
    await page.selectOption('#supply-unit', 'ml');
    await page.fill('#supply-capacity', '500');
    await page.fill('#supply-remaining', '300');
    await page.fill('#supply-threshold', '20');
    await page.click('#supply-submit');
    await page.waitForFunction(() => document.querySelector('#supply-dialog').hidden);
    await page.goto(LIVE + '#/supplies');
    check('live: supply card visible', await page.locator('#supply-grid article.supply-card', { hasText: 'Live Shampoo' }).isVisible());
    check('live: card shows not enough usage data', (await page.locator('#supply-grid article.supply-card', { hasText: 'Live Shampoo' }).textContent()).includes('Not enough usage data'));

    // Two usage events on different days: 50 on Nov 20, 50 on Nov 27 -> 12.5/day, 200 left -> 16 days.
    async function recordUsage(amount, date) {
      await page.locator('#supply-grid article.supply-card', { hasText: 'Live Shampoo' }).getByRole('button', { name: 'Record usage' }).click();
      await page.fill('#usage-amount', String(amount));
      await page.fill('#usage-date', date);
      await page.locator('#usage-form button[type="submit"]').click();
      await page.waitForFunction(() => document.querySelector('#usage-dialog').hidden);
    }
    await recordUsage(50, '2026-11-20');
    await recordUsage(50, '2026-11-27');
    let cardText = await page.locator('#supply-grid article.supply-card', { hasText: 'Live Shampoo' }).textContent();
    check('live: after 2 uses 200 left', cardText.includes('200'));
    check('live: daily use 12.5 ml/day', cardText.includes('12.5 ml/day'), cardText);
    check('live: depletion in 16 days', cardText.includes('in 16 days'), cardText);

    // Refill 200 ml -> 400 left, In Stock.
    await page.locator('#supply-grid article.supply-card', { hasText: 'Live Shampoo' }).getByRole('button', { name: 'Record refill' }).click();
    await page.fill('#refill-amount', '200');
    await page.fill('#refill-date', '2026-11-28');
    await page.locator('#refill-form button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#refill-dialog').hidden);
    cardText = await page.locator('#supply-grid article.supply-card', { hasText: 'Live Shampoo' }).textContent();
    check('live: after refill 400 left', cardText.includes('400'));
    check('live: after refill In Stock', cardText.includes('In Stock'));

    // Persistence after reload, history kept.
    await page.reload({ waitUntil: 'load' });
    await page.goto(LIVE + '#/history');
    check('live: history has 3 entries after reload', (await page.locator('#history-list li').count()) === 3);

    // Service worker controls the live page (after a reload, when it claims);
    // offline reload keeps data.
    await page.reload({ waitUntil: 'load' });
    await sleep(300);
    const swState = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return 'no-sw';
      await navigator.serviceWorker.ready;
      return navigator.serviceWorker.controller ? 'controlled' : 'registered-not-controlling';
    });
    check('live: service worker controls page', swState === 'controlled', swState);
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(600);
    check('live: offline reload shows app', (await page.textContent('h1').catch(() => '')) === 'Dashboard');
    check('live: offline reload keeps supply', (await page.textContent('#stat-total')) === '1');
    await context.setOffline(false);

    // 375px: no overflow, bottom nav visible.
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(LIVE, { waitUntil: 'load' });
    const overflow = await page.evaluate(() => ({ inner: window.innerWidth, scroll: document.documentElement.scrollWidth }));
    check('live: no overflow at 375px', overflow.scroll <= overflow.inner, JSON.stringify(overflow));
    check('live: bottom nav visible at 375px', await page.isVisible('.bottom-nav'));

    check('live: zero page errors (' + pageErrors.length + ')', pageErrors.length === 0, pageErrors.join(' | '));
    check('live: zero console errors (' + consoleErrors.length + ')', consoleErrors.length === 0, consoleErrors.join(' | '));
    check('live: zero external requests (' + externalRequests.length + ')', externalRequests.length === 0, externalRequests.join(' | '));
  } finally {
    await browser.close();
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('Failures: ' + failures.join(', ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
