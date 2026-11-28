// RefillRadar — Node unit tests (calculations, storage, backup).
// Run: node tests/refillradar-unit.js
'use strict';

const assert = require('assert');
const Calc = require('../calculations.js');
const { createStore } = require('../storage.js');
const Backup = require('../backup.js');

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('PASS ' + name);
  } catch (e) {
    console.log('FAIL ' + name + ' — ' + e.message);
    process.exitCode = 1;
  }
}

// ---------- dates ----------
check('parseDate accepts a real date', () => assert.strictEqual(Calc.parseDate('2026-11-28') instanceof Date, true));
check('parseDate rejects 2026-02-30', () => assert.strictEqual(Calc.parseDate('2026-02-30'), null));
check('parseDate accepts leap day 2024-02-29', () => assert.notStrictEqual(Calc.parseDate('2024-02-29'), null));
check('parseDate rejects non-leap 2026-02-29', () => assert.strictEqual(Calc.parseDate('2026-02-29'), null));
check('parseDate rejects bad shapes', () => {
  assert.strictEqual(Calc.parseDate('28-11-2026'), null);
  assert.strictEqual(Calc.parseDate('2026-13-01'), null);
  assert.strictEqual(Calc.parseDate(''), null);
});
check('daysBetween across a year boundary', () => assert.strictEqual(Calc.daysBetween('2026-12-30', '2027-01-02'), 3));
check('daysBetween same day is 0', () => assert.strictEqual(Calc.daysBetween('2026-11-28', '2026-11-28'), 0));
check('addDays rolls over month end', () => assert.strictEqual(Calc.addDays('2026-11-28', 5), '2026-12-03'));
check('isFutureDateString flags tomorrow only', () => {
  assert.strictEqual(Calc.isFutureDateString('2026-11-29', '2026-11-28'), true);
  assert.strictEqual(Calc.isFutureDateString('2026-11-28', '2026-11-28'), false);
  assert.strictEqual(Calc.isFutureDateString('2026-11-27', '2026-11-28'), false);
});

// ---------- daily rate ----------
const twoEvents = [
  { supplyId: 'a', type: 'consumption', quantity: 50, date: '2026-11-20' },
  { supplyId: 'a', type: 'consumption', quantity: 50, date: '2026-11-27' }
];
check('dailyRate uses inclusive calendar days (100ml over Nov 20-27 = 8 days)', () => {
  const r = Calc.dailyRate(twoEvents, 'a');
  assert.ok(Math.abs(r - 100 / 8) < 1e-9, 'got ' + r);
});
check('dailyRate ignores refill events', () => {
  const evs = twoEvents.concat([{ supplyId: 'a', type: 'refill', quantity: 500, date: '2026-11-25' }]);
  assert.ok(Math.abs(Calc.dailyRate(evs, 'a') - 100 / 8) < 1e-9);
});
check('dailyRate ignores other supplies', () => {
  const evs = twoEvents.concat([{ supplyId: 'b', type: 'consumption', quantity: 999, date: '2026-11-21' }]);
  assert.ok(Math.abs(Calc.dailyRate(evs, 'a') - 100 / 8) < 1e-9);
});
// Regression scenarios required by the round-1 review (inclusive days).
check('regression: 100ml/day across 3 consecutive dates is 100/day', () => {
  const evs = [
    { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-26' },
    { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-27' },
    { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-28' }
  ];
  assert.strictEqual(Calc.dailyRate(evs, 'a'), 100);
});
check('regression: 100ml on each of 2 consecutive dates is 100/day', () => {
  const evs = [
    { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-27' },
    { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-28' }
  ];
  assert.strictEqual(Calc.dailyRate(evs, 'a'), 100);
});
check('regression: 100ml on Nov 24 and 28 is 40/day (200 over 5 days)', () => {
  const evs = [
    { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-24' },
    { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-28' }
  ];
  assert.strictEqual(Calc.dailyRate(evs, 'a'), 40);
});
check('regression: multiple events on a single date is insufficient data', () => {
  const evs = [
    { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-28' },
    { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-28' },
    { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-28' }
  ];
  assert.strictEqual(Calc.dailyRate(evs, 'a'), null);
});
check('regression: refill between consumption events is excluded', () => {
  const evs = [
    { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-26' },
    { supplyId: 'a', type: 'refill', quantity: 500, date: '2026-11-27' },
    { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-28' }
  ];
  assert.strictEqual(Calc.dailyRate(evs, 'a'), 200 / 3);
});
check('dailyRate is null for a single event', () => {
  assert.strictEqual(Calc.dailyRate([twoEvents[0]], 'a'), null);
});
check('dailyRate is null when all events share one day', () => {
  const evs = [
    { supplyId: 'a', type: 'consumption', quantity: 50, date: '2026-11-27' },
    { supplyId: 'a', type: 'consumption', quantity: 30, date: '2026-11-27' }
  ];
  assert.strictEqual(Calc.dailyRate(evs, 'a'), null);
});
check('dailyRate is null with no events', () => assert.strictEqual(Calc.dailyRate([], 'a'), null));

// ---------- depletion ----------
// 100/day across Nov 26-28 (inclusive 3 days).
const hundredPerDay = [
  { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-26' },
  { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-27' },
  { supplyId: 'a', type: 'consumption', quantity: 100, date: '2026-11-28' }
];
check('depletionDate is exact for 600 at 100/day', () => {
  assert.strictEqual(Calc.depletionDate({ id: 'a', remaining: 600 }, hundredPerDay, '2026-11-28'), '2026-12-04');
});
check('depletionDate rounds up partial days (650 at 100/day -> 7 days)', () => {
  assert.strictEqual(Calc.depletionDate({ id: 'a', remaining: 650 }, hundredPerDay, '2026-11-28'), '2026-12-05');
});
check('depletionDate is null without enough data', () => {
  assert.strictEqual(Calc.depletionDate({ id: 'a', remaining: 250 }, [hundredPerDay[0]], '2026-11-28'), null);
});
check('depletionDate is null when nothing is left', () => {
  assert.strictEqual(Calc.depletionDate({ id: 'a', remaining: 0 }, hundredPerDay, '2026-11-28'), null);
});
check('daysUntilDepletion counts from today', () => {
  assert.strictEqual(Calc.daysUntilDepletion({ id: 'a', remaining: 600 }, hundredPerDay, '2026-11-28'), 6);
});

// ---------- status ----------
check('stockStatus: 0 left is out', () => assert.strictEqual(Calc.stockStatus({ remaining: 0, capacity: 1000, thresholdPct: 20 }), 'out'));
check('stockStatus: exactly at threshold is low', () => assert.strictEqual(Calc.stockStatus({ remaining: 200, capacity: 1000, thresholdPct: 20 }), 'low'));
check('stockStatus: just above threshold is ok', () => assert.strictEqual(Calc.stockStatus({ remaining: 201, capacity: 1000, thresholdPct: 20 }), 'ok'));
check('refillDueWithin: out of stock is always due', () => {
  assert.strictEqual(Calc.refillDueWithin({ id: 'a', remaining: 0, capacity: 1000, thresholdPct: 20 }, [], 7, '2026-11-28'), true);
});
check('refillDueWithin: depletion in 5 days is due', () => {
  assert.strictEqual(Calc.refillDueWithin({ id: 'a', remaining: 500, capacity: 1000, thresholdPct: 20 }, hundredPerDay, 7, '2026-11-28'), true);
});
check('refillDueWithin: depletion in 8 days is not due', () => {
  assert.strictEqual(Calc.refillDueWithin({ id: 'a', remaining: 800, capacity: 1000, thresholdPct: 20 }, hundredPerDay, 7, '2026-11-28'), false);
});
check('refillDueWithin: no usage data is not due', () => {
  assert.strictEqual(Calc.refillDueWithin({ id: 'a', remaining: 500, capacity: 1000, thresholdPct: 20 }, [], 7, '2026-11-28'), false);
});
check('remainingPct clamps at 100', () => assert.strictEqual(Calc.remainingPct({ remaining: 1200, capacity: 1000 }), 100));

// ---------- formatting ----------
check('formatQty keeps integers plain, 1 decimal otherwise', () => {
  assert.strictEqual(Calc.formatQty(250), '250');
  assert.strictEqual(Calc.formatQty(0.5), '0.5');
  assert.strictEqual(Calc.formatQty(12.34), '12.3');
});
check('formatDateLong renders 28 Nov 2026', () => assert.strictEqual(Calc.formatDateLong('2026-11-28'), 'Nov 28, 2026'));

// ---------- storage ----------
check('storage round trip keeps supplies and history', () => {
  const mem = {};
  const backend = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = v; }, removeItem: (k) => { delete mem[k]; } };
  const s = createStore(backend);
  const d = s.emptyData();
  d.supplies.push({ id: 'x', name: 'Soap' });
  s.save(d);
  const loaded = s.load();
  assert.strictEqual(loaded.data.supplies[0].name, 'Soap');
  assert.strictEqual(loaded.corrupt, null);
});
check('storage preserves corrupt JSON and starts empty', () => {
  const mem = { 'refillradar-v1': '{not json' };
  const backend = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = v; }, removeItem: (k) => { delete mem[k]; } };
  const s = createStore(backend);
  const loaded = s.load();
  assert.strictEqual(loaded.data.supplies.length, 0);
  assert.strictEqual(loaded.corrupt, '{not json');
  assert.strictEqual(s.loadCorrupt(), '{not json');
});
check('storage falls back to memory when backend throws', () => {
  const throwing = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); }, removeItem: () => { throw new Error('no'); } };
  const s = createStore(throwing);
  const d = s.emptyData();
  d.supplies.push({ id: 'y', name: 'Oil' });
  s.save(d);
  assert.strictEqual(s.load().data.supplies[0].name, 'Oil');
});

// ---------- backup ----------
function goodBackup() {
  return {
    version: 1,
    supplies: [{ id: 's1', name: 'Shampoo', category: 'Personal Care', capacity: 500, remaining: 250, unit: 'ml', thresholdPct: 20, purchaseDate: '2026-11-01', notes: '', createdAt: 1, updatedAt: 2 }],
    history: [{ id: 'h1', supplyId: 's1', supplyName: 'Shampoo', type: 'consumption', quantity: 50, date: '2026-11-20', createdAt: 3 }],
    settings: { theme: 'dark' }
  };
}
check('backup validation accepts a good backup', () => {
  const r = Backup.validateBackup(goodBackup());
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.data.supplies[0].name, 'Shampoo');
  assert.strictEqual(r.data.settings.theme, 'dark');
});
check('backup validation rejects bad JSON text', () => {
  assert.strictEqual(Backup.parseBackupText('{oops').ok, false);
});
check('backup validation rejects non-object root', () => {
  assert.strictEqual(Backup.validateBackup([1, 2]).ok, false);
});
check('backup validation rejects missing lists', () => {
  assert.strictEqual(Backup.validateBackup({ version: 1, supplies: [] }).ok, false);
});
check('backup validation rejects a 1-char name', () => {
  const b = goodBackup(); b.supplies[0].name = 'S';
  assert.strictEqual(Backup.validateBackup(b).ok, false);
});
check('backup validation rejects remaining above capacity', () => {
  const b = goodBackup(); b.supplies[0].remaining = 600;
  assert.strictEqual(Backup.validateBackup(b).ok, false);
});
check('backup validation rejects unknown category', () => {
  const b = goodBackup(); b.supplies[0].category = 'Space';
  assert.strictEqual(Backup.validateBackup(b).ok, false);
});
check('backup validation rejects threshold 0', () => {
  const b = goodBackup(); b.supplies[0].thresholdPct = 0;
  assert.strictEqual(Backup.validateBackup(b).ok, false);
});
check('backup validation rejects history for unknown supply', () => {
  const b = goodBackup(); b.history[0].supplyId = 'nope';
  assert.strictEqual(Backup.validateBackup(b).ok, false);
});
check('backup validation rejects duplicate supply ids', () => {
  const b = goodBackup(); b.supplies.push(Object.assign({}, b.supplies[0]));
  assert.strictEqual(Backup.validateBackup(b).ok, false);
});
check('backup validation rejects a bad history date', () => {
  const b = goodBackup(); b.history[0].date = '2026-02-30';
  assert.strictEqual(Backup.validateBackup(b).ok, false);
});
check('backup validation rejects a bad event type', () => {
  const b = goodBackup(); b.history[0].type = 'drank';
  assert.strictEqual(Backup.validateBackup(b).ok, false);
});
check('export JSON round-trips through validation', () => {
  const json = Backup.exportJson(goodBackup());
  const r = Backup.parseBackupText(json);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.data.history[0].quantity, 50);
});
check('CSV header and rows are correct', () => {
  const csv = Backup.historyToCsv([{ date: '2026-11-20', supplyName: 'Shampoo', type: 'consumption', quantity: 50, unit: 'ml' }]);
  assert.ok(csv.startsWith('Date,Supply,Event,Quantity,Unit\r\n'));
  assert.ok(csv.includes('2026-11-20,Shampoo,Used,50,ml'));
});
check('CSV neutralises formula injection', () => {
  const csv = Backup.historyToCsv([{ date: '2026-11-20', supplyName: '=2+5', type: 'consumption', quantity: 50, unit: 'ml' }]);
  assert.ok(csv.includes("'=2+5"), csv);
  const csv2 = Backup.historyToCsv([{ date: '2026-11-20', supplyName: '@x', type: 'consumption', quantity: 50, unit: 'ml' }]);
  assert.ok(csv2.includes("'@x"), csv2);
});
check('CSV quotes commas and quotes in names', () => {
  const csv = Backup.historyToCsv([{ date: '2026-11-20', supplyName: 'Oil, "extra"', type: 'refill', quantity: 1, unit: 'L' }]);
  assert.ok(csv.includes('"Oil, ""extra"""'), csv);
});

console.log(passed + ' unit checks passed');
