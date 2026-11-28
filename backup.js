// RefillRadar — backup export/import and CSV export.
// Import is strictly validated: one bad entry rejects the whole file and the
// existing data stays untouched. CSV cells are neutralised against formula
// injection (=, +, -, @, tab, CR at the start of a cell).

'use strict';

var UNITS = ['ml', 'L', 'g', 'kg', 'pieces', 'rolls'];
var CATEGORIES = ['Personal Care', 'Kitchen', 'Cleaning', 'Laundry', 'Food & Drink', 'Baby & Kids', 'Pets', 'Other'];

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function isFiniteNumber(v) {
  return typeof v === 'number' && isFinite(v);
}

function isIdString(v) {
  return typeof v === 'string' && v.length > 0 && v.length <= 128;
}

function isValidDate(v) {
  if (typeof v !== 'string') return false;
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

function validateSupply(s) {
  if (!isPlainObject(s)) return 'supply must be an object';
  if (!isIdString(s.id)) return 'supply id is missing';
  if (typeof s.name !== 'string' || s.name.trim().length < 2 || s.name.length > 100) return 'supply name must be 2-100 characters';
  if (CATEGORIES.indexOf(s.category) === -1) return 'supply category is not recognised';
  if (!isFiniteNumber(s.capacity) || s.capacity <= 0) return 'supply capacity must be a positive number';
  if (!isFiniteNumber(s.remaining) || s.remaining < 0 || s.remaining > s.capacity) return 'supply remaining must be between 0 and capacity';
  if (UNITS.indexOf(s.unit) === -1) return 'supply unit is not recognised';
  if (!isFiniteNumber(s.thresholdPct) || s.thresholdPct < 1 || s.thresholdPct > 100) return 'supply threshold must be 1-100';
  if (s.purchaseDate !== null && s.purchaseDate !== undefined && s.purchaseDate !== '' && !isValidDate(s.purchaseDate)) return 'supply purchase date is invalid';
  if (s.notes !== undefined && s.notes !== null && (typeof s.notes !== 'string' || s.notes.length > 500)) return 'supply notes must be at most 500 characters';
  if (s.createdAt !== undefined && typeof s.createdAt !== 'number') return 'supply createdAt is invalid';
  if (s.updatedAt !== undefined && typeof s.updatedAt !== 'number') return 'supply updatedAt is invalid';
  return null;
}

function validateHistoryEntry(e, supplyIds) {
  if (!isPlainObject(e)) return 'history entry must be an object';
  if (!isIdString(e.id)) return 'history entry id is missing';
  if (!isIdString(e.supplyId) || supplyIds.indexOf(e.supplyId) === -1) return 'history entry refers to an unknown supply';
  if (!isNonEmptyString(e.supplyName)) return 'history entry supply name is missing';
  if (e.type !== 'consumption' && e.type !== 'refill') return 'history entry type must be consumption or refill';
  if (!isFiniteNumber(e.quantity) || e.quantity <= 0) return 'history entry quantity must be a positive number';
  if (!isValidDate(e.date)) return 'history entry date is invalid';
  if (e.createdAt !== undefined && typeof e.createdAt !== 'number') return 'history entry createdAt is invalid';
  return null;
}

// Returns { ok: true, data } or { ok: false, error }.
function validateBackup(parsed) {
  if (!isPlainObject(parsed)) return { ok: false, error: 'Backup must be a JSON object.' };
  if (parsed.version !== 1 && parsed.version !== undefined) return { ok: false, error: 'Unsupported backup version.' };
  if (!Array.isArray(parsed.supplies) || !Array.isArray(parsed.history)) {
    return { ok: false, error: 'Backup must contain supplies and history lists.' };
  }
  if (parsed.settings !== undefined && !isPlainObject(parsed.settings)) {
    return { ok: false, error: 'Backup settings are invalid.' };
  }
  if (parsed.settings && parsed.settings.theme !== undefined &&
      ['light', 'dark', 'system'].indexOf(parsed.settings.theme) === -1) {
    return { ok: false, error: 'Backup theme is invalid.' };
  }
  var seenSupply = {};
  for (var i = 0; i < parsed.supplies.length; i++) {
    var err = validateSupply(parsed.supplies[i]);
    if (err) return { ok: false, error: 'Supply ' + (i + 1) + ': ' + err + '.' };
    if (seenSupply[parsed.supplies[i].id]) return { ok: false, error: 'Duplicate supply id: ' + parsed.supplies[i].id };
    seenSupply[parsed.supplies[i].id] = true;
  }
  var supplyIds = Object.keys(seenSupply);
  var seenEvent = {};
  for (var j = 0; j < parsed.history.length; j++) {
    var herr = validateHistoryEntry(parsed.history[j], supplyIds);
    if (herr) return { ok: false, error: 'History ' + (j + 1) + ': ' + herr + '.' };
    if (seenEvent[parsed.history[j].id]) return { ok: false, error: 'Duplicate history id: ' + parsed.history[j].id };
    seenEvent[parsed.history[j].id] = true;
  }
  var settings = { theme: 'system' };
  if (parsed.settings && ['light', 'dark', 'system'].indexOf(parsed.settings.theme) !== -1) {
    settings.theme = parsed.settings.theme;
  }
  var supplies = parsed.supplies.map(function (s) {
    return {
      id: s.id,
      name: s.name.trim(),
      category: s.category,
      capacity: s.capacity,
      remaining: s.remaining,
      unit: s.unit,
      thresholdPct: s.thresholdPct,
      purchaseDate: s.purchaseDate || null,
      notes: s.notes || '',
      createdAt: typeof s.createdAt === 'number' ? s.createdAt : Date.now(),
      updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : Date.now()
    };
  });
  var history = parsed.history.map(function (e) {
    return {
      id: e.id,
      supplyId: e.supplyId,
      supplyName: e.supplyName,
      type: e.type,
      quantity: e.quantity,
      date: e.date,
      createdAt: typeof e.createdAt === 'number' ? e.createdAt : Date.now()
    };
  });
  return { ok: true, data: { version: 1, supplies: supplies, history: history, settings: settings } };
}

function parseBackupText(text) {
  var parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: 'File is not valid JSON.' };
  }
  return validateBackup(parsed);
}

function exportJson(data) {
  return JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), supplies: data.supplies, history: data.history, settings: data.settings }, null, 2);
}

function csvCell(value) {
  var s = String(value === null || value === undefined ? '' : value);
  // Neutralise formula injection: cells starting with =, +, -, @, tab or CR.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function historyToCsv(history) {
  var lines = [['Date', 'Supply', 'Event', 'Quantity', 'Unit'].map(csvCell).join(',')];
  var sorted = history.slice().sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });
  sorted.forEach(function (e) {
    lines.push([
      csvCell(e.date),
      csvCell(e.supplyName),
      csvCell(e.type === 'consumption' ? 'Used' : 'Refilled'),
      csvCell(e.quantity),
      csvCell(e.unit || '')
    ].join(','));
  });
  return lines.join('\r\n') + '\r\n';
}

if (typeof window !== 'undefined') {
  window.RefillRadarBackup = {
    UNITS: UNITS,
    CATEGORIES: CATEGORIES,
    validateBackup: validateBackup,
    parseBackupText: parseBackupText,
    exportJson: exportJson,
    historyToCsv: historyToCsv
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    UNITS: UNITS,
    CATEGORIES: CATEGORIES,
    validateBackup: validateBackup,
    parseBackupText: parseBackupText,
    exportJson: exportJson,
    historyToCsv: historyToCsv,
    csvCell: csvCell
  };
}
