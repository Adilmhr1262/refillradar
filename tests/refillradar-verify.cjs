// Round-1 review verification for RefillRadar (Playwright, headless Firefox).
// A: browser restart persistence (persistent profile, full browser close + relaunch).
// B: keyboard-only navigation, form, dialog focus containment, Escape, focus return,
//    system theme following the OS preference.
// C: complete offline flow after the service worker controls the page.
// D: history survives deleting a supply that has history.
// Run: NODE_PATH=<test-tools node_modules> node tests/refillradar-verify.cjs
const { firefox } = require('playwright-core');
const http = require('http');
const fs = require('fs');
const os = require('os');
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

// Tab until the predicate on document.activeElement holds (predicate runs in page).
async function tabUntil(page, fnSource, label, maxTabs = 80) {
  for (let i = 0; i < maxTabs; i++) {
    const ok = await page.evaluate(new Function('return (' + fnSource + ')()'));
    if (ok) return true;
    await page.keyboard.press('Tab');
  }
  console.log('  INFO tabUntil failed for: ' + label);
  return false;
}

(async () => {
  const { server, port } = await serve();
  const base = 'http://127.0.0.1:' + port + '/';
  const browser = await firefox.launch({ headless: true });

  // ============ A. Browser restart persistence ============
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'refillradar-profile-'));
  let ctxA = await firefox.launchPersistentContext(profileDir, { headless: true, viewport: { width: 1280, height: 900 } });
  let pageA = await ctxA.newPage();
  const errorsA = [];
  pageA.on('pageerror', (e) => errorsA.push(String(e)));
  await pageA.goto(base, { waitUntil: 'load' });
  await pageA.click('#dash-empty-add');
  await pageA.fill('#supply-name', 'Restart Oil');
  await pageA.selectOption('#supply-category', 'Kitchen');
  await pageA.selectOption('#supply-unit', 'L');
  await pageA.fill('#supply-capacity', '5');
  await pageA.fill('#supply-remaining', '4');
  await pageA.fill('#supply-threshold', '20');
  await pageA.click('#supply-submit');
  await pageA.waitForFunction(() => document.querySelector('#supply-dialog').hidden);
  await pageA.goto(base + '#/supplies');
  await pageA.locator('#supply-grid article.supply-card', { hasText: 'Restart Oil' }).getByRole('button', { name: 'Record usage' }).click();
  await pageA.fill('#usage-amount', '0.5');
  await pageA.fill('#usage-date', '2026-11-20');
  await pageA.locator('#usage-form button[type="submit"]').click();
  await pageA.waitForFunction(() => document.querySelector('#usage-dialog').hidden);
  await pageA.locator('#supply-grid article.supply-card', { hasText: 'Restart Oil' }).getByRole('button', { name: 'Record usage' }).click();
  await pageA.fill('#usage-amount', '0.5');
  await pageA.fill('#usage-date', '2026-11-27');
  await pageA.locator('#usage-form button[type="submit"]').click();
  await pageA.waitForFunction(() => document.querySelector('#usage-dialog').hidden);
  await pageA.goto(base + '#/settings');
  await pageA.check('input[name="theme"][value="dark"]');
  const beforeRestart = await pageA.evaluate(() => ({
    stored: localStorage.getItem('refillradar-v1'),
    theme: document.documentElement.dataset.theme,
    history: JSON.parse(localStorage.getItem('refillradar-v1')).history.length,
  }));
  check('A setup: 1 supply, 2 history entries, dark theme', beforeRestart.history === 2 && beforeRestart.theme === 'dark');
  await ctxA.close(); // full browser close of this profile

  ctxA = await firefox.launchPersistentContext(profileDir, { headless: true, viewport: { width: 1280, height: 900 } });
  pageA = await ctxA.newPage();
  pageA.on('pageerror', (e) => errorsA.push(String(e)));
  await pageA.goto(base, { waitUntil: 'load' });
  const afterRestart = await pageA.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('refillradar-v1'));
    return {
      stored: localStorage.getItem('refillradar-v1'),
      total: document.querySelector('#stat-total').textContent,
      theme: document.documentElement.dataset.theme,
      history: d.history.length,
      name: d.supplies[0].name,
      remaining: d.supplies[0].remaining,
    };
  });
  check('A: stored data identical after browser restart', afterRestart.stored === beforeRestart.stored);
  check('A: supply name kept (Restart Oil)', afterRestart.name === 'Restart Oil');
  check('A: remaining kept (3 L after two 0.5 uses)', afterRestart.remaining === 3);
  check('A: history kept (2 entries)', afterRestart.history === 2);
  check('A: dark theme kept', afterRestart.theme === 'dark');
  check('A: stats kept (total 1)', afterRestart.total === '1');
  check('A: zero page errors', errorsA.length === 0, errorsA.join(' | '));
  await ctxA.close();

  // ============ B. Keyboard-only ============
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pageB = await ctxB.newPage();
  const errorsB = [];
  pageB.on('pageerror', (e) => errorsB.push(String(e)));
  await pageB.goto(base, { waitUntil: 'load' });
  await pageB.waitForSelector('#dashboard-title');

  // All four sections reachable by Tab + Enter. Forward through the first three;
  // the sidebar sits before main content in tab order, so come back to
  // Dashboard with Shift+Tab (Tab past the last control leaves the page).
  for (const [linkText, heading] of [['My Supplies', 'My Supplies'], ['Usage History', 'Usage History'], ['Settings', 'Settings']]) {
    const reached = await tabUntil(pageB,
      'function () { var a = document.activeElement; return a && a.textContent && a.textContent.trim() === ' + JSON.stringify(linkText) + ' && a.tagName === "A"; }',
      'nav link ' + linkText);
    check('B: Tab reaches nav link ' + linkText, reached);
    if (reached) {
      await pageB.keyboard.press('Enter');
      await sleep(150);
      check('B: Enter opens ' + heading, (await pageB.locator('.page:not([hidden]) h1').textContent()) === heading);
    }
  }
  let backReached = false;
  for (let i = 0; i < 80; i++) {
    const ok = await pageB.evaluate(() => {
      const a = document.activeElement;
      return a && a.textContent && a.textContent.trim() === 'Dashboard' && a.tagName === 'A';
    });
    if (ok) { backReached = true; break; }
    await pageB.keyboard.press('Shift+Tab');
  }
  check('B: Shift+Tab reaches nav link Dashboard', backReached);
  if (backReached) {
    await pageB.keyboard.press('Enter');
    await sleep(150);
    check('B: Enter opens Dashboard', (await pageB.locator('.page:not([hidden]) h1').textContent()) === 'Dashboard');
  }

  // Open the Add Supply dialog by keyboard; focus must land inside it.
  await tabUntil(pageB,
    'function () { var a = document.activeElement; return a && a.id === "dash-add-supply"; }',
    'Add Supply button');
  await pageB.keyboard.press('Enter');
  await sleep(200);
  check('B: dialog opens by keyboard', await pageB.isVisible('#supply-dialog'));
  check('B: focus lands inside dialog', await pageB.evaluate(() => {
    const dlg = document.querySelector('#supply-dialog .dialog');
    return dlg.contains(document.activeElement);
  }));

  // Focus stays inside the dialog over 25 Tabs (focus trap).
  for (let i = 0; i < 25; i++) await pageB.keyboard.press('Tab');
  check('B: focus still inside dialog after 25 Tabs', await pageB.evaluate(() => {
    const dlg = document.querySelector('#supply-dialog .dialog');
    return dlg.contains(document.activeElement);
  }));

  // Escape closes and returns focus to the trigger.
  await pageB.keyboard.press('Escape');
  await sleep(150);
  check('B: Escape closes dialog', await pageB.isHidden('#supply-dialog'));
  check('B: focus returns to Add Supply after Escape', await pageB.evaluate(() => document.activeElement && document.activeElement.id === 'dash-add-supply'));

  // Complete the whole form by keyboard only and submit.
  await pageB.keyboard.press('Enter'); // re-open dialog
  await sleep(200);
  await pageB.keyboard.type('Keyboard Soap');
  await pageB.keyboard.press('Tab'); // category select
  await pageB.keyboard.press('p'); // Personal Care
  await pageB.keyboard.press('Tab'); // unit select
  await pageB.keyboard.press('m'); // ml
  await pageB.keyboard.press('Tab'); // capacity
  await pageB.keyboard.type('500');
  await pageB.keyboard.press('Tab'); // remaining
  await pageB.keyboard.type('100');
  // Date inputs eat Tabs segment by segment, so Tab to the notes field by id.
  const notesReached = await tabUntil(pageB,
    'function () { var a = document.activeElement; return a && a.id === "supply-notes"; }',
    'notes field');
  check('B: Tab reaches notes field', notesReached);
  await pageB.keyboard.type('typed by keyboard');
  const saveReached = await tabUntil(pageB,
    'function () { var a = document.activeElement; return a && a.id === "supply-submit"; }',
    'Save Supply button');
  check('B: Tab reaches Save Supply', saveReached);
  await pageB.keyboard.press('Enter');
  await pageB.waitForFunction(() => document.querySelector('#supply-dialog').hidden);
  await pageB.goto(base + '#/supplies');
  check('B: keyboard form saved Keyboard Soap', await pageB.locator('#supply-grid article.supply-card', { hasText: 'Keyboard Soap' }).isVisible());
  check('B: keyboard form kept notes', (await pageB.locator('#supply-grid article.supply-card', { hasText: 'Keyboard Soap' }).textContent()).includes('typed by keyboard'));
  check('B: focus returns to a visible control after submit', await pageB.evaluate(() => {
    const a = document.activeElement;
    return !!a && a !== document.body && a.offsetParent !== null;
  }));
  // Real delete by keyboard lands focus on a visible control.
  await pageB.locator('#supply-grid article.supply-card', { hasText: 'Keyboard Soap' }).getByRole('button', { name: 'Delete Keyboard Soap' }).click();
  const delReached = await tabUntil(pageB,
    'function () { var a = document.activeElement; return a && a.id === "delete-confirm"; }',
    'Delete Supply button');
  check('B: Tab reaches Delete Supply', delReached);
  await pageB.keyboard.press('Enter');
  await sleep(200);
  check('B: keyboard delete removed the supply', (await pageB.locator('#supply-grid article.supply-card').count()) === 0);
  check('B: focus lands on a visible control after delete', await pageB.evaluate(() => {
    const a = document.activeElement;
    return !!a && a !== document.body && a.offsetParent !== null;
  }));

  // System theme follows the OS preference.
  await pageB.goto(base + '#/settings');
  await pageB.check('input[name="theme"][value="system"]');
  await pageB.emulateMedia({ colorScheme: 'dark' });
  await sleep(150);
  check('B: system theme follows OS dark', await pageB.evaluate(() => document.documentElement.dataset.theme) === 'dark');
  await pageB.emulateMedia({ colorScheme: 'light' });
  await sleep(150);
  check('B: system theme follows OS light', await pageB.evaluate(() => document.documentElement.dataset.theme) === 'light');
  check('B: zero page errors', errorsB.length === 0, errorsB.join(' | '));
  await ctxB.close();

  // ============ C. Full offline flow ============
  const ctxC = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pageC = await ctxC.newPage();
  const errorsC = [];
  const consoleC = [];
  pageC.on('pageerror', (e) => errorsC.push(String(e)));
  pageC.on('console', (m) => { if (m.type() === 'error') consoleC.push(m.text()); });
  await pageC.goto(base, { waitUntil: 'load' });
  // The service worker only takes control after a reload (or claim), so load
  // once more before asking whether it controls the page.
  await pageC.reload({ waitUntil: 'load' });
  await sleep(300);
  const swState = await pageC.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return 'no-sw';
    await navigator.serviceWorker.ready;
    return navigator.serviceWorker.controller ? 'controlled' : 'registered-not-controlling';
  });
  check('C: service worker controls the page', swState === 'controlled', swState);
  await ctxC.setOffline(true);
  await pageC.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await sleep(500);
  check('C: offline reload shows the app', (await pageC.textContent('h1').catch(() => '')) === 'Dashboard');
  await pageC.click('#dash-empty-add');
  await pageC.fill('#supply-name', 'Offline Oil');
  await pageC.selectOption('#supply-category', 'Kitchen');
  await pageC.selectOption('#supply-unit', 'L');
  await pageC.fill('#supply-capacity', '2');
  await pageC.fill('#supply-remaining', '1.5');
  await pageC.click('#supply-submit');
  await pageC.waitForFunction(() => document.querySelector('#supply-dialog').hidden);
  check('C: supply created offline (total 1)', (await pageC.textContent('#stat-total')) === '1');
  await pageC.goto(base + '#/supplies');
  await pageC.locator('#supply-grid article.supply-card', { hasText: 'Offline Oil' }).getByRole('button', { name: 'Record usage' }).click();
  await pageC.fill('#usage-amount', '0.5');
  await pageC.fill('#usage-date', '2026-11-27');
  await pageC.locator('#usage-form button[type="submit"]').click();
  await pageC.waitForFunction(() => document.querySelector('#usage-dialog').hidden);
  await pageC.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await pageC.waitForFunction(() => document.querySelector('#stat-total').textContent === '1', null, { timeout: 10000 }).catch(() => {});
  check('C: offline reload keeps the supply', (await pageC.textContent('#stat-total')) === '1');
  await pageC.goto(base + '#/history');
  check('C: offline usage kept in history', (await pageC.locator('#history-list li').count()) === 1);
  const dlOffline = pageC.waitForEvent('download');
  await pageC.goto(base + '#/settings');
  await pageC.click('#export-json');
  const dl = await dlOffline;
  const offlineJson = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  check('C: JSON backup exports offline (1 supply, 1 history)', offlineJson.supplies.length === 1 && offlineJson.history.length === 1);
  await ctxC.setOffline(false);
  check('C: zero page errors', errorsC.length === 0, errorsC.join(' | '));
  check('C: zero console errors', consoleC.length === 0, consoleC.join(' | '));
  await ctxC.close();

  // ============ D. History survives deleting a supply ============
  const ctxD = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pageD = await ctxD.newPage();
  await pageD.goto(base, { waitUntil: 'load' });
  await pageD.click('#dash-empty-add');
  await pageD.fill('#supply-name', 'Doomed Detergent');
  await pageD.selectOption('#supply-category', 'Cleaning');
  await pageD.fill('#supply-capacity', '1000');
  await pageD.fill('#supply-remaining', '500');
  await pageD.click('#supply-submit');
  await pageD.waitForFunction(() => document.querySelector('#supply-dialog').hidden);
  await pageD.goto(base + '#/supplies');
  await pageD.locator('#supply-grid article.supply-card', { hasText: 'Doomed Detergent' }).getByRole('button', { name: 'Record usage' }).click();
  await pageD.fill('#usage-amount', '50');
  await pageD.fill('#usage-date', '2026-11-27');
  await pageD.locator('#usage-form button[type="submit"]').click();
  await pageD.waitForFunction(() => document.querySelector('#usage-dialog').hidden);
  await pageD.locator('#supply-grid article.supply-card', { hasText: 'Doomed Detergent' }).getByRole('button', { name: 'Delete Doomed Detergent' }).click();
  await pageD.click('#delete-confirm');
  await sleep(150);
  await pageD.goto(base + '#/history');
  check('D: history keeps the deleted supply entry', (await pageD.locator('#history-list li').count()) === 1);
  check('D: deleted supply name still shown', (await pageD.textContent('#history-list')).includes('Doomed Detergent'));
  await ctxD.close();

  await browser.close();
  server.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('Failures: ' + failures.join(', ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
