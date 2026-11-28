// RefillRadar — persistence layer (localStorage with in-memory fallback).
// Corrupt stored JSON is preserved under KEY + '.corrupt' so nothing is lost.

'use strict';

var KEY = 'refillradar-v1';
var CORRUPT_KEY = KEY + '.corrupt';

function createStore(backend) {
  var memory = {};
  var store = backend || null;

  function readRaw(key) {
    if (store) {
      try {
        return store.getItem(key);
      } catch (e) {
        return memory[key] === undefined ? null : memory[key];
      }
    }
    return memory[key] === undefined ? null : memory[key];
  }

  function writeRaw(key, value) {
    if (store) {
      try {
        store.setItem(key, value);
        return;
      } catch (e) {
        memory[key] = value;
        return;
      }
    }
    memory[key] = value;
  }

  function removeRaw(key) {
    if (store) {
      try { store.removeItem(key); } catch (e) { /* fall through */ }
    }
    delete memory[key];
  }

  function emptyData() {
    return { version: 1, supplies: [], history: [], settings: { theme: 'system' } };
  }

  function load() {
    var raw = readRaw(KEY);
    if (raw === null || raw === undefined || raw === '') {
      return { data: emptyData(), corrupt: null };
    }
    try {
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.supplies) || !Array.isArray(parsed.history)) {
        throw new Error('Unexpected data shape');
      }
      if (!parsed.settings || typeof parsed.settings !== 'object') parsed.settings = { theme: 'system' };
      return { data: parsed, corrupt: null };
    } catch (e) {
      // Preserve the unreadable payload instead of deleting it.
      try { writeRaw(CORRUPT_KEY, raw); } catch (e2) { /* ignore */ }
      return { data: emptyData(), corrupt: raw };
    }
  }

  function save(data) {
    writeRaw(KEY, JSON.stringify(data));
  }

  function loadCorrupt() {
    return readRaw(CORRUPT_KEY);
  }

  function clearCorrupt() {
    removeRaw(CORRUPT_KEY);
  }

  function clearAll() {
    removeRaw(KEY);
    removeRaw(CORRUPT_KEY);
  }

  return {
    KEY: KEY,
    CORRUPT_KEY: CORRUPT_KEY,
    emptyData: emptyData,
    load: load,
    save: save,
    loadCorrupt: loadCorrupt,
    clearCorrupt: clearCorrupt,
    clearAll: clearAll
  };
}

// Browser global: window.RefillRadarStore = createStore(localStorage)
if (typeof window !== 'undefined') {
  window.RefillRadarStore = { createStore: createStore, KEY: KEY, CORRUPT_KEY: CORRUPT_KEY };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { createStore: createStore, KEY: KEY, CORRUPT_KEY: CORRUPT_KEY };
}
