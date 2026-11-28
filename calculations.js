// RefillRadar — pure calculation helpers (no DOM, no storage).
// All dates are local "YYYY-MM-DD" strings; never compare UTC instants.

'use strict';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function pad2(n) {
  return String(n).padStart(2, '0');
}

// Local YYYY-MM-DD for a Date object (no UTC shift).
function toLocalDateString(date) {
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

function todayString() {
  return toLocalDateString(new Date());
}

// Parse "YYYY-MM-DD" into a local-midnight Date, or null when invalid.
function parseDate(str) {
  if (typeof str !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
  return d;
}

function isValidDateString(str) {
  return parseDate(str) !== null;
}

function isFutureDateString(str, today) {
  const d = parseDate(str);
  const t = parseDate(today || todayString());
  if (!d || !t) return false;
  return d.getTime() > t.getTime();
}

// Whole days from a to b (b - a), local dates only.
function daysBetween(aStr, bStr) {
  const a = parseDate(aStr);
  const b = parseDate(bStr);
  if (!a || !b) return null;
  return Math.round((b.getTime() - a.getTime()) / MS_PER_DAY);
}

// Add n days to a local date string.
function addDays(dateStr, n) {
  const d = parseDate(dateStr);
  if (!d) return null;
  d.setDate(d.getDate() + n);
  return toLocalDateString(d);
}

// Consumption events for one supply, oldest first.
function consumptionEvents(history, supplyId) {
  return history
    .filter(function (e) { return e.supplyId === supplyId && e.type === 'consumption'; })
    .slice()
    .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
}

// Daily consumption rate (units/day), or null when there is not enough data.
// Rule: at least 2 consumption events on distinct dates. Rate = total
// consumed / inclusive calendar days from the earliest to the latest
// consumption event (both endpoint days counted: Nov 26-28 is 3 days, not 2).
// Date-only records cannot say which part of a day the use fell in, so the
// rate is an estimate over whole observed days. A single event, or several
// events all on one day, never invents a prediction.
function dailyRate(history, supplyId) {
  const events = consumptionEvents(history, supplyId);
  if (events.length < 2) return null;
  const first = events[0].date;
  const last = events[events.length - 1].date;
  if (first === last) return null;
  const observedDays = daysBetween(first, last) + 1;
  if (observedDays < 2) return null;
  const total = events.reduce(function (sum, e) { return sum + e.quantity; }, 0);
  if (!(total > 0)) return null;
  return total / observedDays;
}

// Estimated depletion date ("YYYY-MM-DD"), or null when not enough data or
// nothing is left. daysLeft is rounded up: 5.2 days means it runs out during
// day 6, so the depletion date is today + 6 days.
function depletionDate(supply, history, today) {
  const now = today || todayString();
  if (!(supply.remaining > 0)) return null;
  const rate = dailyRate(history, supply.id);
  if (rate === null || !(rate > 0)) return null;
  const daysLeft = Math.ceil(supply.remaining / rate);
  return addDays(now, daysLeft);
}

function daysUntilDepletion(supply, history, today) {
  const dep = depletionDate(supply, history, today);
  if (!dep) return null;
  return daysBetween(today || todayString(), dep);
}

// Derived stock status; never stored.
function stockStatus(supply) {
  if (!(supply.remaining > 0)) return 'out';
  if (supply.capacity > 0 && (supply.remaining / supply.capacity) * 100 <= supply.thresholdPct) return 'low';
  return 'ok';
}

function statusLabel(status) {
  if (status === 'out') return 'Out of Stock';
  if (status === 'low') return 'Running Low';
  return 'In Stock';
}

// True when a refill is due within the next `withinDays` days (default 7).
// Out-of-stock supplies are always due.
function refillDueWithin(supply, history, withinDays, today) {
  const now = today || todayString();
  if (!(supply.remaining > 0)) return true;
  const dep = depletionDate(supply, history, now);
  if (!dep) return false;
  const days = daysBetween(now, dep);
  return days !== null && days <= (withinDays === undefined ? 7 : withinDays);
}

function remainingPct(supply) {
  if (!(supply.capacity > 0)) return 0;
  return Math.min(100, Math.max(0, (supply.remaining / supply.capacity) * 100));
}

// Human number formatting: integers stay integers, decimals get at most 1 place,
// thousands separated (1,000) for readability.
function formatQty(n) {
  if (!isFinite(n)) return '0';
  const rounded = Math.round(n * 10) / 10;
  return rounded.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

function formatRate(n) {
  if (!isFinite(n)) return '0';
  if (n >= 100) return String(Math.round(n));
  return (Math.round(n * 10) / 10).toString();
}

function formatDateLong(dateStr) {
  const d = parseDate(dateStr);
  if (!d) return dateStr || '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return months[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
}

if (typeof window !== 'undefined') {
  window.RefillRadarCalc = {
    MS_PER_DAY: MS_PER_DAY,
    pad2: pad2,
    toLocalDateString: toLocalDateString,
    todayString: todayString,
    parseDate: parseDate,
    isValidDateString: isValidDateString,
    isFutureDateString: isFutureDateString,
    daysBetween: daysBetween,
    addDays: addDays,
    consumptionEvents: consumptionEvents,
    dailyRate: dailyRate,
    depletionDate: depletionDate,
    daysUntilDepletion: daysUntilDepletion,
    stockStatus: stockStatus,
    statusLabel: statusLabel,
    refillDueWithin: refillDueWithin,
    remainingPct: remainingPct,
    formatQty: formatQty,
    formatRate: formatRate,
    formatDateLong: formatDateLong
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    MS_PER_DAY: MS_PER_DAY,
    pad2: pad2,
    toLocalDateString: toLocalDateString,
    todayString: todayString,
    parseDate: parseDate,
    isValidDateString: isValidDateString,
    isFutureDateString: isFutureDateString,
    daysBetween: daysBetween,
    addDays: addDays,
    consumptionEvents: consumptionEvents,
    dailyRate: dailyRate,
    depletionDate: depletionDate,
    daysUntilDepletion: daysUntilDepletion,
    stockStatus: stockStatus,
    statusLabel: statusLabel,
    refillDueWithin: refillDueWithin,
    remainingPct: remainingPct,
    formatQty: formatQty,
    formatRate: formatRate,
    formatDateLong: formatDateLong
  };
}
