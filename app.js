// RefillRadar — app logic. Vanilla JS, no dependencies, no external requests.
// Data lives in localStorage under key refillradar-v1 (see storage.js).

(function () {
  'use strict';

  var Calc = window.RefillRadarCalc;
  var Store = window.RefillRadarStore;
  var Backup = window.RefillRadarBackup;

  var store = Store.createStore(window.localStorage);
  var loaded = store.load();
  var data = loaded.data;
  var corruptRaw = loaded.corrupt;

  var CATEGORIES = Backup.CATEGORIES;
  var UNITS = Backup.UNITS;

  var filters = {
    search: '',
    category: 'all',
    status: 'all',
    sort: 'priority',
    histSupply: 'all',
    histType: 'all',
    histFrom: '',
    histTo: ''
  };

  // ---------- tiny DOM helpers (textContent only, never innerHTML with user data) ----------
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36);
  }

  function save() { store.save(data); }

  function supplyById(id) {
    for (var i = 0; i < data.supplies.length; i++) {
      if (data.supplies[i].id === id) return data.supplies[i];
    }
    return null;
  }

  function touch(supply) { supply.updatedAt = Date.now(); }

  // ---------- toast ----------
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 3500);
  }

  // ---------- dialogs + focus ----------
  var dialogTrigger = null;
  var openDialogId = null;

  function focusableIn(dialog) {
    var list = dialog.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])');
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var n = list[i];
      if (!n.disabled && n.offsetParent !== null) out.push(n);
    }
    return out;
  }

  function openDialog(id, trigger) {
    closeDialog();
    dialogTrigger = trigger || document.activeElement;
    openDialogId = id;
    var overlay = $(id);
    overlay.hidden = false;
    var dlg = overlay.querySelector('.dialog');
    var focusables = focusableIn(dlg);
    if (focusables.length) focusables[0].focus();
    else dlg.focus();
  }

  function closeDialog() {
    if (!openDialogId) return;
    $(openDialogId).hidden = true;
    openDialogId = null;
  }

  // After a dialog action re-renders the page, put keyboard focus back on the
  // control that opened the dialog, or the first visible Add button, or the
  // current page heading. (Without this, focus falls to <body> when the
  // trigger disappears in a re-render.)
  function restoreDialogFocus() {
    setTimeout(function () {
      if (dialogTrigger && document.contains(dialogTrigger) && dialogTrigger.offsetParent !== null) {
        dialogTrigger.focus();
        return;
      }
      var candidates = document.querySelectorAll('#dash-add-supply, #supplies-add, #dash-empty-add, #supplies-empty-add');
      for (var i = 0; i < candidates.length; i++) {
        if (!candidates[i].hidden && candidates[i].offsetParent !== null) {
          candidates[i].focus();
          return;
        }
      }
      var page = document.querySelector('.page:not([hidden]) h1');
      if (page) { page.setAttribute('tabindex', '-1'); page.focus(); }
    }, 0);
  }

  function closeDialogAndRestore() {
    closeDialog();
    restoreDialogFocus();
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && openDialogId) {
      e.preventDefault();
      closeDialogAndRestore();
      return;
    }
    // Simple focus trap: Tab wraps inside the open dialog.
    if (e.key === 'Tab' && openDialogId) {
      var dlg = $(openDialogId).querySelector('.dialog');
      var items = focusableIn(dlg);
      if (!items.length) return;
      var first = items[0];
      var last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  document.querySelectorAll('.dialog-overlay').forEach(function (overlay) {
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) closeDialogAndRestore();
    });
    overlay.querySelectorAll('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', closeDialogAndRestore);
    });
  });

  // ---------- theme ----------
  var mediaDark = window.matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    var setting = (data.settings && data.settings.theme) || 'system';
    var dark = setting === 'dark' || (setting === 'system' && mediaDark.matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    document.querySelectorAll('input[name="theme"]').forEach(function (r) {
      r.checked = r.value === setting;
    });
  }
  mediaDark.addEventListener('change', applyTheme);
  document.querySelectorAll('input[name="theme"]').forEach(function (r) {
    r.addEventListener('change', function () {
      data.settings.theme = r.value;
      save();
      applyTheme();
    });
  });

  // ---------- routing ----------
  var PAGES = ['dashboard', 'supplies', 'history', 'settings'];
  function currentPage() {
    var h = (window.location.hash || '').replace(/^#\/?/, '');
    return PAGES.indexOf(h) !== -1 ? h : 'dashboard';
  }
  function renderPage() {
    var page = currentPage();
    PAGES.forEach(function (p) {
      $('page-' + p).hidden = p !== page;
    });
    document.querySelectorAll('[data-page]').forEach(function (link) {
      link.classList.toggle('active', link.getAttribute('data-page') === page);
    });
    // If navigation hid the element holding keyboard focus, move focus to the
    // visible page heading instead of leaving it on a hidden control.
    var active = document.activeElement;
    if (active && active !== document.body) {
      var holder = active.closest ? active.closest('.page') : null;
      if (holder && holder.hidden) {
        var heading = $('page-' + page).querySelector('h1');
        if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus(); }
      }
    }
    // Keep every section fresh, including hidden ones, so stats and lists are
    // never stale when the app loads on a non-dashboard page.
    renderDashboard();
    renderSupplies();
    renderHistory();
    renderSettings();
    rebuildHistorySupplyOptions();
  }
  window.addEventListener('hashchange', renderPage);

  // ---------- dashboard ----------
  function renderDashboard() {
    var today = Calc.todayString();
    var total = data.supplies.length;
    var low = 0, out = 0, due = 0;
    data.supplies.forEach(function (s) {
      var st = Calc.stockStatus(s);
      if (st === 'low') low++;
      if (st === 'out') out++;
      if (Calc.refillDueWithin(s, data.history, 7, today)) due++;
    });
    $('stat-total').textContent = String(total);
    $('stat-low').textContent = String(low);
    $('stat-out').textContent = String(out);
    $('stat-due').textContent = String(due);

    $('dash-empty').hidden = total !== 0;

    // Upcoming refills: out of stock first, then soonest depletion date.
    var upcoming = data.supplies.filter(function (s) {
      return Calc.refillDueWithin(s, data.history, 7, today);
    });
    upcoming.sort(function (a, b) {
      var sa = Calc.stockStatus(a), sb = Calc.stockStatus(b);
      if (sa === 'out' && sb !== 'out') return -1;
      if (sb === 'out' && sa !== 'out') return 1;
      var da = Calc.daysUntilDepletion(a, data.history, today);
      var db = Calc.daysUntilDepletion(b, data.history, today);
      if (da === null && db === null) return a.name.localeCompare(b.name);
      if (da === null) return 1;
      if (db === null) return -1;
      if (da !== db) return da - db;
      return a.name.localeCompare(b.name);
    });
    var upList = $('upcoming-list');
    clear(upList);
    if (!upcoming.length) {
      upList.appendChild(el('p', 'muted', total === 0 ? 'Add a supply to see refill predictions here.' : 'Nothing due in the next 7 days.'));
    } else {
      upcoming.slice(0, 5).forEach(function (s) {
        var row = el('div', 'mini-item');
        row.appendChild(el('span', 'mini-name', s.name));
        var meta;
        if (Calc.stockStatus(s) === 'out') meta = 'Out of stock — refill now';
        else {
          var days = Calc.daysUntilDepletion(s, data.history, today);
          var dep = Calc.depletionDate(s, data.history, today);
          meta = days === 0 ? 'Runs out today' : 'Runs out ' + Calc.formatDateLong(dep) + ' (in ' + days + ' day' + (days === 1 ? '' : 's') + ')';
        }
        row.appendChild(el('span', 'mini-meta', meta));
        upList.appendChild(row);
      });
    }

    // Recently updated.
    var recent = data.supplies.slice().sort(function (a, b) { return b.updatedAt - a.updatedAt; }).slice(0, 5);
    var recList = $('recent-list');
    clear(recList);
    if (!recent.length) {
      recList.appendChild(el('p', 'muted', 'Nothing updated yet.'));
    } else {
      recent.forEach(function (s) {
        var row = el('div', 'mini-item');
        row.appendChild(el('span', 'mini-name', s.name));
        row.appendChild(el('span', 'mini-meta', Calc.statusLabel(Calc.stockStatus(s)) + ' · ' + Calc.formatQty(s.remaining) + ' / ' + Calc.formatQty(s.capacity) + ' ' + s.unit));
        recList.appendChild(row);
      });
    }
  }

  // ---------- supplies ----------
  function filteredSupplies() {
    var q = filters.search.trim().toLowerCase();
    var list = data.supplies.filter(function (s) {
      if (filters.category !== 'all' && s.category !== filters.category) return false;
      var st = Calc.stockStatus(s);
      if (filters.status !== 'all' && st !== filters.status) return false;
      if (q) {
        var hay = (s.name + ' ' + s.category + ' ' + (s.notes || '')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    var today = Calc.todayString();
    if (filters.sort === 'alpha') {
      list.sort(function (a, b) { return a.name.localeCompare(b.name); });
    } else if (filters.sort === 'recent') {
      list.sort(function (a, b) { return b.createdAt - a.createdAt; });
    } else if (filters.sort === 'lowest') {
      list.sort(function (a, b) { return Calc.remainingPct(a) - Calc.remainingPct(b); });
    } else {
      // Refill priority: out, then low, then ok; soonest depletion first.
      var rank = { out: 0, low: 1, ok: 2 };
      list.sort(function (a, b) {
        var ra = rank[Calc.stockStatus(a)], rb = rank[Calc.stockStatus(b)];
        if (ra !== rb) return ra - rb;
        var da = Calc.daysUntilDepletion(a, data.history, today);
        var db = Calc.daysUntilDepletion(b, data.history, today);
        if (da === null && db === null) return a.name.localeCompare(b.name);
        if (da === null) return 1;
        if (db === null) return -1;
        if (da !== db) return da - db;
        return a.name.localeCompare(b.name);
      });
    }
    return list;
  }

  function supplyCard(s) {
    var today = Calc.todayString();
    var st = Calc.stockStatus(s);
    var pct = Calc.remainingPct(s);
    var rate = Calc.dailyRate(data.history, s.id);
    var dep = Calc.depletionDate(s, data.history, today);
    var days = dep === null ? null : Calc.daysBetween(today, dep);

    var card = el('article', 'supply-card');
    var head = el('div', 'supply-head');
    var titleWrap = el('div');
    titleWrap.appendChild(el('h2', 'supply-name', s.name));
    titleWrap.appendChild(el('p', 'supply-category', s.category));
    head.appendChild(titleWrap);
    var badge = el('span', 'badge badge-' + st, Calc.statusLabel(st));
    head.appendChild(badge);
    card.appendChild(head);

    var bar = el('div', 'progress');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-valuenow', String(Math.round(pct)));
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    bar.setAttribute('aria-label', 'Remaining quantity for ' + s.name);
    var fill = el('div', 'progress-fill' + (st === 'low' ? ' low' : st === 'out' ? ' out' : ''));
    fill.style.width = pct + '%';
    bar.appendChild(fill);
    card.appendChild(bar);

    var nums = el('div', 'supply-numbers');
    var rem = el('p', 'supply-remaining');
    rem.appendChild(document.createTextNode(Calc.formatQty(s.remaining) + ' '));
    var small = el('small', null, '/ ' + Calc.formatQty(s.capacity) + ' ' + s.unit);
    rem.appendChild(small);
    nums.appendChild(rem);
    nums.appendChild(el('span', 'supply-pct', Math.round(pct) + '% left'));
    card.appendChild(nums);

    var facts = el('dl', 'supply-facts');
    var dt1 = el('dt', null, 'Daily use');
    var dd1 = el('dd', null, rate === null ? 'Not enough usage data' : Calc.formatRate(rate) + ' ' + s.unit + '/day');
    facts.appendChild(dt1); facts.appendChild(dd1);
    var dt2 = el('dt', null, 'Runs out');
    var dd2 = el('dd', null, dep === null ? 'Not enough usage data' : Calc.formatDateLong(dep) + (days === 0 ? ' (today)' : ' (in ' + days + ' day' + (days === 1 ? '' : 's') + ')'));
    facts.appendChild(dt2); facts.appendChild(dd2);
    if (s.purchaseDate) {
      facts.appendChild(el('dt', null, 'Purchased'));
      facts.appendChild(el('dd', null, Calc.formatDateLong(s.purchaseDate)));
    }
    if (s.thresholdPct) {
      facts.appendChild(el('dt', null, 'Low-stock alert'));
      facts.appendChild(el('dd', null, 'At ' + s.thresholdPct + '% of capacity'));
    }
    card.appendChild(facts);

    if (s.notes) card.appendChild(el('p', 'supply-notes', s.notes));

    var actions = el('div', 'card-actions');
    var useBtn = el('button', 'btn', 'Record usage');
    useBtn.type = 'button';
    useBtn.addEventListener('click', function () { openUsageDialog(s, useBtn); });
    actions.appendChild(useBtn);
    var refillBtn = el('button', 'btn', 'Record refill');
    refillBtn.type = 'button';
    refillBtn.addEventListener('click', function () { openRefillDialog(s, refillBtn); });
    actions.appendChild(refillBtn);
    var editBtn = el('button', 'btn icon-btn', 'Edit');
    editBtn.type = 'button';
    editBtn.setAttribute('aria-label', 'Edit ' + s.name);
    editBtn.addEventListener('click', function () { openSupplyDialog(s, editBtn); });
    actions.appendChild(editBtn);
    var delBtn = el('button', 'btn icon-btn', 'Delete');
    delBtn.type = 'button';
    delBtn.setAttribute('aria-label', 'Delete ' + s.name);
    delBtn.addEventListener('click', function () { openDeleteDialog(s, delBtn); });
    actions.appendChild(delBtn);
    card.appendChild(actions);
    return card;
  }

  function renderSupplies() {
    var list = filteredSupplies();
    var grid = $('supply-grid');
    clear(grid);
    list.forEach(function (s) { grid.appendChild(supplyCard(s)); });
    $('supplies-empty').hidden = list.length !== 0;
  }

  // ---------- history ----------
  function filteredHistory() {
    var list = data.history.slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return (a.createdAt || 0) - (b.createdAt || 0);
    }).reverse();
    return list.filter(function (e) {
      if (filters.histSupply !== 'all' && e.supplyId !== filters.histSupply) return false;
      if (filters.histType !== 'all' && e.type !== filters.histType) return false;
      if (filters.histFrom && e.date < filters.histFrom) return false;
      if (filters.histTo && e.date > filters.histTo) return false;
      return true;
    });
  }

  function renderHistory() {
    var list = filteredHistory();
    var ul = $('history-list');
    clear(ul);
    list.forEach(function (e) {
      var supply = supplyById(e.supplyId);
      var unit = e.unit || (supply ? supply.unit : '');
      var li = el('li', 'history-item');
      var icon = el('span', 'history-icon' + (e.type === 'refill' ? ' refill' : ''), e.type === 'refill' ? '+' : '−');
      icon.setAttribute('aria-hidden', 'true');
      li.appendChild(icon);
      var body = el('div', 'history-body');
      body.appendChild(el('p', 'history-title', e.supplyName));
      body.appendChild(el('p', 'history-meta', (e.type === 'consumption' ? 'Used' : 'Refilled') + ' · ' + Calc.formatDateLong(e.date)));
      li.appendChild(body);
      li.appendChild(el('span', 'history-qty', (e.type === 'consumption' ? '−' : '+') + Calc.formatQty(e.quantity) + ' ' + unit));
      ul.appendChild(li);
    });
    $('history-empty').hidden = data.history.length !== 0;
    $('history-count').textContent = list.length + ' of ' + data.history.length + ' events shown';
  }

  function rebuildHistorySupplyOptions() {
    var sel = $('history-supply');
    var current = filters.histSupply;
    clear(sel);
    sel.appendChild(new Option('All supplies', 'all'));
    var seen = {};
    data.history.forEach(function (e) {
      if (seen[e.supplyId]) return;
      seen[e.supplyId] = true;
      var supply = supplyById(e.supplyId);
      var label = supply ? supply.name : e.supplyName + ' (deleted)';
      sel.appendChild(new Option(label, e.supplyId));
    });
    sel.value = seen[current] || current === 'all' ? current : 'all';
    filters.histSupply = sel.value;
  }

  // ---------- settings ----------
  function renderSettings() {
    var size = 0;
    try {
      var raw = window.localStorage.getItem(Store.KEY);
      size = raw ? raw.length : 0;
    } catch (e) { size = 0; }
    $('storage-info').textContent = data.supplies.length + ' supplies, ' + data.history.length + ' history events stored on this device' +
      (size ? ' (' + (size / 1024).toFixed(1) + ' KB).' : '.');
    $('corrupt-box').hidden = !corruptRaw;
  }

  // ---------- validation ----------
  function parsePositiveNumber(value) {
    if (value === '' || value === null || value === undefined) return null;
    var n = Number(value);
    return isFinite(n) ? n : null;
  }

  function validateSupplyForm() {
    var name = $('supply-name').value.trim();
    var category = $('supply-category').value;
    var unit = $('supply-unit').value;
    var capacity = parsePositiveNumber($('supply-capacity').value);
    var remaining = parsePositiveNumber($('supply-remaining').value);
    var threshold = parsePositiveNumber($('supply-threshold').value);
    var purchase = $('supply-purchase').value;
    var notes = $('supply-notes').value;
    var existingId = $('supply-id').value || null;

    if (name.length < 2 || name.length > 100) return { error: 'Product name must be 2–100 characters.' };
    if (CATEGORIES.indexOf(category) === -1) return { error: 'Choose a category.' };
    if (UNITS.indexOf(unit) === -1) return { error: 'Choose a unit.' };
    if (capacity === null || capacity <= 0) return { error: 'Maximum capacity must be a positive number.' };
    if (remaining === null || remaining < 0) return { error: 'Current remaining must be 0 or more.' };
    if (remaining > capacity) return { error: 'Current remaining cannot be more than the maximum capacity (' + Calc.formatQty(capacity) + ' ' + unit + ').' };
    if (threshold === null || !Number.isInteger(threshold) || threshold < 1 || threshold > 100) return { error: 'Low-stock threshold must be a whole number from 1 to 100.' };
    if (purchase && (!Calc.isValidDateString(purchase) || Calc.isFutureDateString(purchase))) return { error: 'Purchase date cannot be in the future.' };
    if (notes.length > 500) return { error: 'Notes must be at most 500 characters.' };
    return {
      error: null,
      supply: {
        id: existingId || uid(),
        name: name,
        category: category,
        capacity: capacity,
        remaining: remaining,
        unit: unit,
        thresholdPct: threshold,
        purchaseDate: purchase || null,
        notes: notes.trim(),
        createdAt: existingId && supplyById(existingId) ? supplyById(existingId).createdAt : Date.now(),
        updatedAt: Date.now()
      }
    };
  }

  function showFormError(id, msg) {
    var p = $(id);
    if (!msg) { p.hidden = true; p.textContent = ''; return; }
    p.textContent = msg;
    p.hidden = false;
  }

  // ---------- supply dialog ----------
  function fillSelectOptions() {
    var cat = $('supply-category');
    clear(cat);
    CATEGORIES.forEach(function (c) { cat.appendChild(new Option(c, c)); });
    var unit = $('supply-unit');
    clear(unit);
    UNITS.forEach(function (u) { unit.appendChild(new Option(u, u)); });
    var filterCat = $('filter-category');
    clear(filterCat);
    filterCat.appendChild(new Option('All categories', 'all'));
    CATEGORIES.forEach(function (c) { filterCat.appendChild(new Option(c, c)); });
  }

  function openSupplyDialog(supply, trigger) {
    $('supply-form').reset();
    showFormError('supply-form-error', null);
    if (supply) {
      $('supply-dialog-title').textContent = 'Edit Supply';
      $('supply-submit').textContent = 'Save Changes';
      $('supply-id').value = supply.id;
      $('supply-name').value = supply.name;
      $('supply-category').value = supply.category;
      $('supply-unit').value = supply.unit;
      $('supply-capacity').value = supply.capacity;
      $('supply-remaining').value = supply.remaining;
      $('supply-threshold').value = supply.thresholdPct;
      $('supply-purchase').value = supply.purchaseDate || '';
      $('supply-notes').value = supply.notes || '';
    } else {
      $('supply-dialog-title').textContent = 'Add Supply';
      $('supply-submit').textContent = 'Save Supply';
      $('supply-id').value = '';
      $('supply-category').value = CATEGORIES[0];
      $('supply-unit').value = UNITS[0];
      $('supply-threshold').value = '20';
    }
    openDialog('supply-dialog', trigger);
  }

  $('supply-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var result = validateSupplyForm();
    if (result.error) { showFormError('supply-form-error', result.error); return; }
    var s = result.supply;
    var existing = supplyById(s.id);
    if (existing) {
      var idx = data.supplies.indexOf(existing);
      data.supplies[idx] = s;
      toast(s.name + ' updated.');
    } else {
      data.supplies.push(s);
      toast(s.name + ' added.');
    }
    save();
    closeDialogAndRestore();
    renderPage();
  });

  // ---------- usage dialog ----------
  function openUsageDialog(supply, trigger) {
    showFormError('usage-form-error', null);
    $('usage-supply-id').value = supply.id;
    $('usage-dialog-title').textContent = 'Record Usage — ' + supply.name;
    $('usage-supply-line').textContent = 'Remaining: ' + Calc.formatQty(supply.remaining) + ' / ' + Calc.formatQty(supply.capacity) + ' ' + supply.unit;
    $('usage-hint').textContent = 'At most ' + Calc.formatQty(supply.remaining) + ' ' + supply.unit + ' (what is left).';
    $('usage-amount').value = '';
    $('usage-date').value = Calc.todayString();
    $('usage-date').max = Calc.todayString();
    openDialog('usage-dialog', trigger);
  }

  $('usage-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var supply = supplyById($('usage-supply-id').value);
    if (!supply) { showFormError('usage-form-error', 'That supply no longer exists.'); return; }
    var amount = parsePositiveNumber($('usage-amount').value);
    var date = $('usage-date').value;
    if (amount === null || amount <= 0) { showFormError('usage-form-error', 'Amount used must be a positive number.'); return; }
    if (amount > supply.remaining) { showFormError('usage-form-error', 'You only have ' + Calc.formatQty(supply.remaining) + ' ' + supply.unit + ' left — you cannot use ' + Calc.formatQty(amount) + ' ' + supply.unit + '.'); return; }
    if (!Calc.isValidDateString(date) || Calc.isFutureDateString(date)) { showFormError('usage-form-error', 'Date cannot be in the future.'); return; }
    supply.remaining = Math.round((supply.remaining - amount) * 1000) / 1000;
    touch(supply);
    data.history.push({
      id: uid(),
      supplyId: supply.id,
      supplyName: supply.name,
      type: 'consumption',
      quantity: amount,
      unit: supply.unit,
      date: date,
      createdAt: Date.now()
    });
    save();
    closeDialogAndRestore();
    renderPage();
    toast('Recorded ' + Calc.formatQty(amount) + ' ' + supply.unit + ' used from ' + supply.name + '.');
  });

  // ---------- refill dialog ----------
  function openRefillDialog(supply, trigger) {
    showFormError('refill-form-error', null);
    $('refill-supply-id').value = supply.id;
    $('refill-dialog-title').textContent = 'Record Refill — ' + supply.name;
    $('refill-supply-line').textContent = 'Remaining: ' + Calc.formatQty(supply.remaining) + ' / ' + Calc.formatQty(supply.capacity) + ' ' + supply.unit;
    var room = Math.round((supply.capacity - supply.remaining) * 1000) / 1000;
    $('refill-hint').textContent = 'Room left: ' + Calc.formatQty(room) + ' ' + supply.unit + ' (capacity ' + Calc.formatQty(supply.capacity) + ' ' + supply.unit + ').';
    $('refill-amount').value = '';
    $('refill-date').value = Calc.todayString();
    $('refill-date').max = Calc.todayString();
    openDialog('refill-dialog', trigger);
  }

  $('refill-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var supply = supplyById($('refill-supply-id').value);
    if (!supply) { showFormError('refill-form-error', 'That supply no longer exists.'); return; }
    var amount = parsePositiveNumber($('refill-amount').value);
    var date = $('refill-date').value;
    if (amount === null || amount <= 0) { showFormError('refill-form-error', 'Amount added must be a positive number.'); return; }
    var room = Math.round((supply.capacity - supply.remaining) * 1000) / 1000;
    if (amount > room) { showFormError('refill-form-error', 'That would exceed the capacity of ' + Calc.formatQty(supply.capacity) + ' ' + supply.unit + '. The most you can add is ' + Calc.formatQty(room) + ' ' + supply.unit + '.'); return; }
    if (!Calc.isValidDateString(date) || Calc.isFutureDateString(date)) { showFormError('refill-form-error', 'Date cannot be in the future.'); return; }
    supply.remaining = Math.round((supply.remaining + amount) * 1000) / 1000;
    touch(supply);
    data.history.push({
      id: uid(),
      supplyId: supply.id,
      supplyName: supply.name,
      type: 'refill',
      quantity: amount,
      unit: supply.unit,
      date: date,
      createdAt: Date.now()
    });
    save();
    closeDialogAndRestore();
    renderPage();
    toast('Recorded a refill of ' + Calc.formatQty(amount) + ' ' + supply.unit + ' for ' + supply.name + '.');
  });

  // ---------- delete supply ----------
  var pendingDeleteId = null;
  function openDeleteDialog(supply, trigger) {
    pendingDeleteId = supply.id;
    $('delete-dialog-text').textContent = 'Delete "' + supply.name + '"?';
    openDialog('delete-dialog', trigger);
  }
  $('delete-confirm').addEventListener('click', function () {
    var supply = supplyById(pendingDeleteId);
    if (supply) {
      data.supplies = data.supplies.filter(function (s) { return s.id !== supply.id; });
      save();
      toast(supply.name + ' deleted. Its history was kept.');
    }
    pendingDeleteId = null;
    closeDialogAndRestore();
    renderPage();
  });

  // ---------- delete all ----------
  $('delete-all-open').addEventListener('click', function () {
    $('delete-all-input').value = '';
    $('delete-all-submit').disabled = true;
    showFormError('delete-all-error', null);
    openDialog('delete-all-dialog', this);
  });
  $('delete-all-input').addEventListener('input', function () {
    $('delete-all-submit').disabled = $('delete-all-input').value !== 'DELETE';
  });
  $('delete-all-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if ($('delete-all-input').value !== 'DELETE') {
      showFormError('delete-all-error', 'Type DELETE exactly to confirm.');
      return;
    }
    store.clearAll();
    data = store.load().data;
    corruptRaw = null;
    filters.search = '';
    filters.category = 'all';
    filters.status = 'all';
    filters.histSupply = 'all';
    filters.histType = 'all';
    filters.histFrom = '';
    filters.histTo = '';
    $('search-input').value = '';
    $('filter-category').value = 'all';
    $('filter-status').value = 'all';
    $('history-type').value = 'all';
    $('history-from').value = '';
    $('history-to').value = '';
    rebuildHistorySupplyOptions();
    closeDialogAndRestore();
    renderPage();
    toast('All data deleted.');
  });

  // ---------- downloads ----------
  function download(filename, content, mime) {
    var blob = new Blob([content], { type: mime || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 0);
  }

  function exportJsonFile() {
    download('refillradar-backup-' + Calc.todayString() + '.json', Backup.exportJson(data), 'application/json');
    toast('Backup downloaded.');
  }
  $('export-json').addEventListener('click', exportJsonFile);

  function historyWithUnits() {
    return data.history.map(function (e) {
      var supply = supplyById(e.supplyId);
      var copy = {};
      for (var k in e) copy[k] = e[k];
      copy.unit = e.unit || (supply ? supply.unit : '');
      return copy;
    });
  }

  function exportCsvFile() {
    if (!data.history.length) { toast('No history to export yet.'); return; }
    download('refillradar-history-' + Calc.todayString() + '.csv', Backup.historyToCsv(historyWithUnits()), 'text/csv');
    toast('History CSV downloaded.');
  }
  $('settings-export-csv').addEventListener('click', exportCsvFile);
  $('history-export-csv').addEventListener('click', exportCsvFile);

  $('import-file').addEventListener('change', function () {
    var file = this.files && this.files[0];
    if (!file) return;
    var status = $('import-status');
    var reader = new FileReader();
    reader.onload = function () {
      var result = Backup.parseBackupText(String(reader.result || ''));
      if (!result.ok) {
        status.textContent = 'Import failed: ' + result.error + ' Your current data was not changed.';
        return;
      }
      data = result.data;
      save();
      store.clearCorrupt();
      corruptRaw = null;
      applyTheme();
      rebuildHistorySupplyOptions();
      renderPage();
      status.textContent = 'Import complete: ' + data.supplies.length + ' supplies and ' + data.history.length + ' history events restored.';
      toast('Backup imported.');
    };
    reader.onerror = function () {
      status.textContent = 'Import failed: the file could not be read.';
    };
    reader.readAsText(file);
    this.value = '';
  });

  $('download-corrupt').addEventListener('click', function () {
    if (corruptRaw) download('refillradar-corrupt-data.txt', corruptRaw, 'text/plain');
  });
  $('dismiss-corrupt').addEventListener('click', function () {
    store.clearCorrupt();
    corruptRaw = null;
    renderSettings();
  });

  // ---------- toolbar wiring ----------
  $('dash-add-supply').addEventListener('click', function () { openSupplyDialog(null, this); });
  $('dash-empty-add').addEventListener('click', function () { openSupplyDialog(null, this); });
  $('supplies-add').addEventListener('click', function () { openSupplyDialog(null, this); });
  $('supplies-empty-add').addEventListener('click', function () { openSupplyDialog(null, this); });

  $('search-input').addEventListener('input', function () {
    filters.search = this.value;
    renderSupplies();
  });
  $('filter-category').addEventListener('change', function () {
    filters.category = this.value;
    renderSupplies();
  });
  $('filter-status').addEventListener('change', function () {
    filters.status = this.value;
    renderSupplies();
  });
  $('sort-select').addEventListener('change', function () {
    filters.sort = this.value;
    renderSupplies();
  });

  $('history-supply').addEventListener('change', function () {
    filters.histSupply = this.value;
    renderHistory();
  });
  $('history-type').addEventListener('change', function () {
    filters.histType = this.value;
    renderHistory();
  });
  $('history-from').addEventListener('change', function () {
    filters.histFrom = this.value;
    renderHistory();
  });
  $('history-to').addEventListener('change', function () {
    filters.histTo = this.value;
    renderHistory();
  });
  $('history-clear').addEventListener('click', function () {
    filters.histSupply = 'all';
    filters.histType = 'all';
    filters.histFrom = '';
    filters.histTo = '';
    $('history-supply').value = 'all';
    $('history-type').value = 'all';
    $('history-from').value = '';
    $('history-to').value = '';
    renderHistory();
  });

  // ---------- init ----------
  fillSelectOptions();
  rebuildHistorySupplyOptions();
  applyTheme();
  renderPage();
})();
