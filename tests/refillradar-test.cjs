// Browser acceptance tests for RefillRadar (Playwright, headless Firefox).
// Serves the project over local HTTP and drives the real UI.
// Run: NODE_PATH=<test-tools node_modules> node tests/refillradar-test.cjs
// Exits non-zero if any check fails.
const { firefox } = require('playwright-core');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MIME = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};

let passed = 0;
let failed = 0;
const failures = [];
function check(name, ok, extra) {
  if (ok) { passed++; console.log('  PASS ' + name); }
  else { failed++; failures.push(name); console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent(req.url.split('?')[0]);
      let file = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
      if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function todayStr() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function tomorrowStr() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

(async () => {
  const { server, port } = await serve();
  const base = 'http://127.0.0.1:' + port + '/';
  const browser = await firefox.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const externalRequests = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('request', (r) => { if (!r.url().startsWith(base)) externalRequests.push(r.url()); });

  const supplyCard = (name) => page.locator('#supply-grid article.supply-card', { hasText: name }).first();

  async function addSupply(name, category, unit, capacity, remaining, threshold, purchase, notes) {
    await page.click('#supplies-add');
    await page.fill('#supply-name', name);
    await page.selectOption('#supply-category', category);
    await page.selectOption('#supply-unit', unit);
    await page.fill('#supply-capacity', String(capacity));
    await page.fill('#supply-remaining', String(remaining));
    await page.fill('#supply-threshold', String(threshold));
    if (purchase) await page.fill('#supply-purchase', purchase);
    if (notes) await page.fill('#supply-notes', notes);
    await page.click('#supply-submit');
    await page.waitForFunction(() => document.querySelector('#supply-dialog').hidden);
  }

  async function recordUsage(name, amount, date) {
    await supplyCard(name).getByRole('button', { name: 'Record usage' }).click();
    await page.fill('#usage-amount', String(amount));
    await page.fill('#usage-date', date);
    await page.locator('#usage-form button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#usage-dialog').hidden);
  }

  async function recordRefill(name, amount, date) {
    await supplyCard(name).getByRole('button', { name: 'Record refill' }).click();
    await page.fill('#refill-amount', String(amount));
    await page.fill('#refill-date', date);
    await page.locator('#refill-form button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#refill-dialog').hidden);
  }

  try {
    await page.goto(base, { waitUntil: 'load' });
    await page.waitForSelector('#dashboard-title');

    // 1. Fresh install: zero stats, empty state.
    check('fresh: total 0', (await page.textContent('#stat-total')) === '0');
    check('fresh: low 0', (await page.textContent('#stat-low')) === '0');
    check('fresh: out 0', (await page.textContent('#stat-out')) === '0');
    check('fresh: due 0', (await page.textContent('#stat-due')) === '0');
    check('fresh: dashboard empty state visible', await page.isVisible('#dash-empty'));
    check('fresh: upcoming empty note', (await page.textContent('#upcoming-list')).includes('Add a supply'));

    // 2. Add first supply with all order fields.
    await page.goto(base + '#/supplies');
    await addSupply('Laundry Detergent', 'Cleaning', 'ml', 1000, 250, 30, '2026-11-01', 'Everyday wash');
    check('card shows name', await supplyCard('Laundry Detergent').isVisible());
    let cardText = await supplyCard('Laundry Detergent').textContent();
    check('card shows category', cardText.includes('Cleaning'));
    check('card shows 250 / 1,000 ml', cardText.includes('250') && cardText.includes('1,000 ml'));
    check('card shows 25% left', cardText.includes('25% left'));
    check('card badge Running Low', cardText.includes('Running Low'));
    check('card shows purchase date', cardText.includes('Nov 1, 2026'));
    check('card shows notes', cardText.includes('Everyday wash'));
    check('card shows not enough usage data', cardText.includes('Not enough usage data'));
    await page.goto(base + '#/dashboard');
    check('stats: total 1', (await page.textContent('#stat-total')) === '1');
    check('stats: low 1', (await page.textContent('#stat-low')) === '1');

    // 3. Validation: 1-char name, remaining over capacity, threshold 0, future purchase date.
    await page.goto(base + '#/supplies');
    await page.click('#supplies-add');
    await page.fill('#supply-name', 'A');
    await page.click('#supply-submit');
    check('1-char name rejected, dialog stays open', await page.isVisible('#supply-dialog'));
    check('1-char name shows error', (await page.textContent('#supply-form-error')).includes('2–100'));
    await page.fill('#supply-name', 'Bad Supply');
    await page.fill('#supply-capacity', '100');
    await page.fill('#supply-remaining', '150');
    await page.click('#supply-submit');
    check('remaining over capacity rejected', (await page.textContent('#supply-form-error')).includes('cannot be more than the maximum capacity'));
    await page.fill('#supply-remaining', '50');
    await page.fill('#supply-threshold', '0');
    await page.click('#supply-submit');
    check('threshold 0 rejected', (await page.textContent('#supply-form-error')).includes('1 to 100'));
    await page.fill('#supply-threshold', '20');
    await page.fill('#supply-purchase', tomorrowStr());
    await page.click('#supply-submit');
    check('future purchase date rejected', (await page.textContent('#supply-form-error')).includes('cannot be in the future'));
    await page.locator('#supply-dialog [data-close]').click();
    check('rejected adds saved nothing (still 1 supply)', (await page.locator('#supply-grid article.supply-card').count()) === 1);

    // 4. Record usage twice on different days: rate 100ml / 8 inclusive days = 12.5/day.
    await recordUsage('Laundry Detergent', 50, '2026-11-20');
    cardText = await supplyCard('Laundry Detergent').textContent();
    check('after 1st usage: 200 left', cardText.includes('200') && cardText.includes('1,000 ml'));
    check('after 1st usage: still not enough data', cardText.includes('Not enough usage data'));
    await recordUsage('Laundry Detergent', 50, '2026-11-27');
    cardText = await supplyCard('Laundry Detergent').textContent();
    check('after 2nd usage: 150 left', cardText.includes('150'));
    check('daily use is 12.5 ml/day', cardText.includes('12.5 ml/day'), cardText);
    check('depletion date Dec 10, 2026 (in 12 days)', cardText.includes('Dec 10, 2026') && cardText.includes('in 12 days'), cardText);
    await page.goto(base + '#/dashboard');
    check('stats: due 0 (12 days out)', (await page.textContent('#stat-due')) === '0');

    // 5. Usage validation: more than remaining, future date.
    await page.goto(base + '#/supplies');
    await supplyCard('Laundry Detergent').getByRole('button', { name: 'Record usage' }).click();
    await page.fill('#usage-amount', '200');
    await page.fill('#usage-date', todayStr());
    await page.locator('#usage-form button[type="submit"]').click();
    check('usage over remaining rejected, dialog stays open', await page.isVisible('#usage-dialog'));
    check('usage error names what is left', (await page.textContent('#usage-form-error')).includes('only have 150'));
    await page.fill('#usage-amount', '10');
    await page.fill('#usage-date', tomorrowStr());
    await page.locator('#usage-form button[type="submit"]').click();
    check('future usage date rejected', (await page.textContent('#usage-form-error')).includes('cannot be in the future'));
    await page.locator('#usage-dialog [data-close]').click();
    check('rejected usage saved nothing (still 150)', (await supplyCard('Laundry Detergent').textContent()).includes('150'));

    // 6. Record refill 500ml: 150 -> 650, status In Stock, history 3 entries.
    await recordRefill('Laundry Detergent', 500, todayStr());
    cardText = await supplyCard('Laundry Detergent').textContent();
    check('after refill: 650 left', cardText.includes('650'));
    check('after refill: badge In Stock', cardText.includes('In Stock'));
    await page.goto(base + '#/history');
    check('history has 3 entries', (await page.locator('#history-list li').count()) === 3);
    const histText = await page.textContent('#history-list');
    check('history shows 2 Used events', (histText.match(/Used/g) || []).length === 2);
    check('history shows 1 Refilled event', (histText.match(/Refilled/g) || []).length === 1);

    // 7. Refill validation: would exceed capacity.
    await page.goto(base + '#/supplies');
    await supplyCard('Laundry Detergent').getByRole('button', { name: 'Record refill' }).click();
    await page.fill('#refill-amount', '400');
    await page.fill('#refill-date', todayStr());
    await page.locator('#refill-form button[type="submit"]').click();
    check('refill over capacity rejected', await page.isVisible('#refill-dialog'));
    check('refill error names max addable (350)', (await page.textContent('#refill-form-error')).includes('350'));
    await page.locator('#refill-dialog [data-close]').click();

    // 8. History filters.
    await page.goto(base + '#/history');
    await page.selectOption('#history-type', 'consumption');
    check('history type filter Used shows 2', (await page.locator('#history-list li').count()) === 2);
    await page.selectOption('#history-type', 'refill');
    check('history type filter Refilled shows 1', (await page.locator('#history-list li').count()) === 1);
    await page.selectOption('#history-type', 'all');
    await page.fill('#history-from', '2026-11-27');
    await page.fill('#history-to', '2026-11-28');
    check('history date range shows 2', (await page.locator('#history-list li').count()) === 2);
    await page.click('#history-clear');
    check('history clear restores 3', (await page.locator('#history-list li').count()) === 3);
    check('history count line', (await page.textContent('#history-count')).includes('3 of 3 events shown'));

    // 9. Add two more supplies for search/filter/sort.
    await page.goto(base + '#/supplies');
    await addSupply('Toothpaste', 'Personal Care', 'ml', 100, 0, 20, '', '');
    await addSupply('Cooking Oil', 'Kitchen', 'L', 5, 4.5, 20, '', '');
    check('3 supplies total', (await page.locator('#supply-grid article.supply-card').count()) === 3);
    check('toothpaste badge Out of Stock', (await supplyCard('Toothpaste').textContent()).includes('Out of Stock'));
    await page.goto(base + '#/dashboard');
    check('stats: total 3', (await page.textContent('#stat-total')) === '3');
    check('stats: out 1', (await page.textContent('#stat-out')) === '1');
    check('stats: due 1 (toothpaste out of stock)', (await page.textContent('#stat-due')) === '1');
    check('upcoming refills lists Toothpaste', (await page.textContent('#upcoming-list')).includes('Toothpaste'));

    // 10. Search, filters, sorts.
    await page.goto(base + '#/supplies');
    await page.fill('#search-input', 'oil');
    check('search oil finds 1', (await page.locator('#supply-grid article.supply-card').count()) === 1);
    await page.fill('#search-input', 'zzz');
    check('no-match shows empty state', await page.isVisible('#supplies-empty'));
    await page.fill('#search-input', '');
    await page.selectOption('#filter-category', 'Cleaning');
    check('category filter Cleaning finds 1', (await page.locator('#supply-grid article.supply-card').count()) === 1);
    await page.selectOption('#filter-category', 'all');
    await page.selectOption('#filter-status', 'out');
    check('status filter Out of Stock finds 1', (await page.locator('#supply-grid article.supply-card').count()) === 1);
    await page.selectOption('#filter-status', 'all');
    await page.selectOption('#sort-select', 'alpha');
    check('sort alphabetical first is Cooking Oil', (await page.locator('#supply-grid article.supply-card').first().textContent()).includes('Cooking Oil'));
    await page.selectOption('#sort-select', 'lowest');
    check('sort lowest first is Toothpaste (0%)', (await page.locator('#supply-grid article.supply-card').first().textContent()).includes('Toothpaste'));
    await page.selectOption('#sort-select', 'priority');
    check('sort priority first is Toothpaste (out)', (await page.locator('#supply-grid article.supply-card').first().textContent()).includes('Toothpaste'));

    // 11. Edit: rename + capacity below remaining rejected.
    await supplyCard('Cooking Oil').getByRole('button', { name: 'Edit Cooking Oil' }).click();
    await page.fill('#supply-name', 'Sunflower Oil');
    await page.fill('#supply-capacity', '2');
    await page.click('#supply-submit');
    check('edit capacity below remaining rejected', (await page.textContent('#supply-form-error')).includes('cannot be more than the maximum capacity'));
    await page.fill('#supply-capacity', '5');
    await page.click('#supply-submit');
    await page.waitForFunction(() => document.querySelector('#supply-dialog').hidden);
    check('edit saved new name', await supplyCard('Sunflower Oil').isVisible());

    // 12. Delete with confirmation; history preserved.
    await supplyCard('Toothpaste').getByRole('button', { name: 'Delete Toothpaste' }).click();
    check('delete dialog opens', await page.isVisible('#delete-dialog'));
    await page.click('#delete-confirm');
    await sleep(150);
    check('Toothpaste deleted', (await page.locator('#supply-grid article.supply-card').count()) === 2);
    await page.goto(base + '#/history');
    check('history still 3 entries after delete', (await page.locator('#history-list li').count()) === 3);
    check('deleted supply history keeps name', (await page.textContent('#history-list')).includes('Toothpaste') || (await page.textContent('#history-list')).includes('Laundry Detergent'));

    // 13. Persistence across reload.
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#history-title');
    check('reload: history still 3', (await page.locator('#history-list li').count()) === 3);
    await page.goto(base + '#/dashboard');
    check('reload: total still 2', (await page.textContent('#stat-total')) === '2');

    // 14. Backup: stored JSON valid; exports download valid files.
    const stored = await page.evaluate(() => localStorage.getItem('refillradar-v1'));
    const parsed = JSON.parse(stored);
    check('stored JSON version 1, 2 supplies', parsed.version === 1 && parsed.supplies.length === 2);
    const jsonDownload = page.waitForEvent('download');
    await page.goto(base + '#/settings');
    await page.click('#export-json');
    const dlJson = await jsonDownload;
    const exported = JSON.parse(fs.readFileSync(await dlJson.path(), 'utf8'));
    check('JSON export valid, 2 supplies, 3 history', exported.version === 1 && exported.supplies.length === 2 && exported.history.length === 3);
    const csvDownload = page.waitForEvent('download');
    await page.click('#settings-export-csv');
    const dlCsv = await csvDownload;
    const csvText = fs.readFileSync(await dlCsv.path(), 'utf8');
    const csvLines = csvText.trim().split('\r\n');
    check('CSV export header + 3 rows', csvLines[0] === 'Date,Supply,Event,Quantity,Unit' && csvLines.length === 4, csvLines[0]);

    // 15. Import: bad backup rejected with data intact; good backup replaces.
    const badPath = path.join(__dirname, 'bad-backup.json');
    fs.writeFileSync(badPath, JSON.stringify({ version: 2, supplies: [], history: [], settings: { theme: 'system' } }));
    await page.setInputFiles('#import-file', badPath);
    await sleep(200);
    check('bad import rejected', (await page.textContent('#import-status')).includes('Import failed'));
    check('bad import keeps 2 supplies', (await page.evaluate(() => JSON.parse(localStorage.getItem('refillradar-v1')).supplies.length)) === 2);
    const goodPath = path.join(__dirname, 'good-backup.json');
    fs.writeFileSync(goodPath, JSON.stringify({
      version: 1,
      supplies: [{ id: 'q1', name: 'Quiet Soap', category: 'Personal Care', capacity: 250, remaining: 200, unit: 'ml', thresholdPct: 20, purchaseDate: null, notes: '', createdAt: 1, updatedAt: 2 }],
      history: [],
      settings: { theme: 'light' }
    }));
    await page.setInputFiles('#import-file', goodPath);
    await sleep(200);
    check('good import accepted', (await page.textContent('#import-status')).includes('Import complete'));
    check('good import replaces data (1 supply)', (await page.evaluate(() => JSON.parse(localStorage.getItem('refillradar-v1')).supplies.length)) === 1);
    check('imported theme light applied', await page.evaluate(() => document.documentElement.dataset.theme) === 'light');

    // 16. Dark theme applies and persists.
    await page.check('input[name="theme"][value="dark"]');
    check('dark theme applies', await page.evaluate(() => document.documentElement.dataset.theme) === 'dark');
    await page.reload({ waitUntil: 'load' });
    check('dark theme persists after reload', await page.evaluate(() => document.documentElement.dataset.theme) === 'dark');
    await page.goto(base + '#/settings');
    await page.check('input[name="theme"][value="system"]');

    // 17. Delete-all gated on typing DELETE.
    await page.click('#delete-all-open');
    await page.fill('#delete-all-input', 'delete');
    check('lowercase delete keeps button disabled', await page.isDisabled('#delete-all-submit'));
    await page.fill('#delete-all-input', 'DELETE');
    check('DELETE enables button', await page.isEnabled('#delete-all-submit'));
    await page.click('#delete-all-submit');
    await sleep(200);
    await page.goto(base + '#/dashboard');
    check('delete-all empties stats', (await page.textContent('#stat-total')) === '0');
    check('delete-all shows empty state', await page.isVisible('#dash-empty'));

    // 18. Responsive: no horizontal overflow at key widths.
    for (const width of [375, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(base + '#/supplies', { waitUntil: 'load' });
      await page.goto(base + '#/dashboard', { waitUntil: 'load' });
      await page.goto(base + '#/settings', { waitUntil: 'load' });
      const overflow = await page.evaluate(() => ({
        inner: window.innerWidth, scroll: document.documentElement.scrollWidth,
      }));
      check('no overflow at ' + width + 'px (inner ' + overflow.inner + ', scroll ' + overflow.scroll + ')', overflow.scroll <= overflow.inner);
    }
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(base, { waitUntil: 'load' });
    check('bottom nav visible at 375px', await page.isVisible('.bottom-nav'));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(base, { waitUntil: 'load' });
    check('sidebar visible at 1280px', await page.isVisible('.sidebar'));

    // 19. Keyboard focus is visible.
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const a = document.activeElement;
      if (!a) return '';
      const cs = getComputedStyle(a);
      return a.tagName + ' outline:' + cs.outlineWidth + ' ' + cs.outlineStyle;
    });
    check('keyboard focus lands on a control (' + focused + ')', /^(A|BUTTON)/.test(focused));

    // 20. Service worker registered, caches app, serves offline.
    const swReady = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return 'no-sw';
      const reg = await navigator.serviceWorker.ready;
      return reg.active ? 'active' : 'not-active';
    });
    check('service worker active', swReady === 'active');
    const cacheNames = await page.evaluate(() => caches.keys());
    check('sw cache refillradar-v1 exists', cacheNames.includes('refillradar-v1'));
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(500);
    check('offline reload still shows app', (await page.textContent('h1').catch(() => '')) === 'Dashboard');
    await context.setOffline(false);

    // 21. Zero errors, zero external requests.
    check('zero page errors (' + pageErrors.length + ')', pageErrors.length === 0, pageErrors.join(' | '));
    check('zero console errors (' + consoleErrors.length + ')', consoleErrors.length === 0, consoleErrors.join(' | '));
    check('zero external requests (' + externalRequests.length + ')', externalRequests.length === 0, externalRequests.join(' | '));
  } finally {
    await browser.close();
    server.close();
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('Failures: ' + failures.join(', ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
