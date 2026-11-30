// Organiser view: PIN, then joined / sorting / finished and every value's count, refreshed every 10 s.
// The PIN only hides this page (its SHA-256 hash is in config.js); the data behind it is group counts,
// and the full results stay in the private Google Sheet (online) or on the laptop (offline).
import { readTarget, saveTarget, getJson, postJson } from './endpoint.js';
import { sha256Hex } from './sha256.js';

const KEY = 'wcrp-cardsort-admin';
const IDLE_KEY = 'wcrp-cardsort-admin-idle'; // set just before an automatic logout, so the PIN screen can say why
const REFRESH_MS = 10000;
const IDLE_WARN_S = 20; // WCAG 2.2.1: warn, and give at least 20 s to stay with one simple action
const $ = (sel) => document.querySelector(sel);
const cfg = window.CARD_SORT_CONFIG || {};
const expected = String(cfg.adminPinHash || '').trim().toLowerCase();

let timer = 0;
let lastCounts = [];
let lastFinished = 0;

init();

function init() {
  if (!/^[0-9a-f]{64}$/.test(expected)) {
    $('#nopin').hidden = false;
    return;
  }
  let ok = false;
  try {
    ok = sessionStorage.getItem(KEY) === expected;
  } catch {
    /* storage blocked: ask every time */
  }
  let idle = false;
  try {
    idle = sessionStorage.getItem(IDLE_KEY) === '1';
    sessionStorage.removeItem(IDLE_KEY);
  } catch {
    /* storage blocked */
  }
  if (ok) unlock(false);
  else {
    $('#lock').hidden = false;
    $('#idle-note-time').textContent = idleLabel();
    $('#idle-note').hidden = !idle;
    $('#pin').focus();
  }
  $('#pin-form').addEventListener('submit', checkPin);
}

async function checkPin(e) {
  e.preventDefault();
  const input = $('#pin');
  const btn = $('#pin-btn');
  if (btn.getAttribute('aria-disabled') === 'true') return;
  btn.setAttribute('aria-disabled', 'true');
  const [hash] = await Promise.all([sha256Hex(input.value.trim()), new Promise((r) => setTimeout(r, 400))]); // slows guessing a little
  btn.removeAttribute('aria-disabled');
  if (hash === expected) {
    try {
      sessionStorage.setItem(KEY, hash);
    } catch {
      /* fine: it just asks again next time */
    }
    input.value = '';
    unlock(true);
    return;
  }
  $('#pin-error').hidden = false;
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', 'pin-error');
  input.select();
}

function unlock(focus) {
  $('#lock').hidden = true;
  $('#dash').hidden = false;
  $('#event-name').textContent = (cfg.eventName && typeof cfg.eventName === 'object' ? cfg.eventName.en : cfg.eventName) || ''; // English on the projector
  $('#top-n').textContent = Number(cfg.topN) === 10 ? 10 : 5;
  renderLinks();
  if (focus) $('#dash-title').focus();
  $('#refresh-btn').addEventListener('click', load);
  $('#lock-btn').addEventListener('click', () => logout(false));
  $('#csv-btn').addEventListener('click', downloadCsv);
  wireReset();
  wireClear();
  wireIdle();
  load();
}

/** Back to the PIN screen. A reload also drops anything typed and stops the refresh timer. */
function logout(idle) {
  try {
    sessionStorage.removeItem(KEY);
    if (idle) sessionStorage.setItem(IDLE_KEY, '1');
  } catch {
    /* ignore */
  }
  location.reload();
}

// ---------- Automatic logout after config.adminIdleSeconds without activity ----------
// The 10-second data refresh is not activity; a tap, click, key, scroll or mouse movement is.

function idleSeconds() {
  const n = Number(cfg.adminIdleSeconds);
  return Number.isFinite(n) && n >= 30 ? Math.round(n) : 60; // under 30 s would leave too little time to work
}

function idleLabel() {
  const s = idleSeconds();
  if (s % 60 === 0) return s === 60 ? '1 minute' : `${s / 60} minutes`;
  return `${s} seconds`;
}

function wireIdle() {
  const limitMs = idleSeconds() * 1000;
  const warnMs = Math.min(IDLE_WARN_S * 1000, limitMs / 2);
  const box = $('#idle-warning');
  let last = Date.now();
  let done = false;

  const tick = () => {
    if (done) return;
    const left = limitMs - (Date.now() - last);
    if (left <= 0) {
      done = true;
      logout(true);
      return;
    }
    if (left <= warnMs) {
      if (box.hidden) {
        box.hidden = false;
        // Filled after showing, so screen readers announce it once (the countdown itself is not read out)
        $('#idle-warning-text').textContent = 'Nothing has happened on this page for a while. You will be logged out soon.';
      }
      $('#idle-secs').textContent = String(Math.ceil(left / 1000));
    } else if (!box.hidden) {
      box.hidden = true;
      $('#idle-warning-text').textContent = '';
    }
  };
  const active = (e) => {
    // Once the warning shows, moving the mouse towards "Stay logged in" must not make it vanish under the
    // pointer: then only a click, tap, key or scroll counts.
    if (e && e.type === 'pointermove' && !box.hidden) return;
    last = Date.now();
    if (!box.hidden) tick();
  };

  for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'input']) {
    document.addEventListener(type, active, { passive: true, capture: true });
  }
  window.addEventListener('scroll', active, { passive: true, capture: true });
  $('#idle-stay').addEventListener('click', active);
  // Background tabs slow timers down: check as soon as the tab is seen again
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') tick();
  });
  setInterval(tick, 1000);
}

// What "Reset this phone" clears: the session (answers, device ID, the one-entry lock), the tutorial and
// newsletter flags, so the phone behaves like a new one. Kept: the language choice, and the outbox, so
// anything not yet sent still reaches the Sheet.
const PHONE_KEYS = ['wcrp-cardsort-v1', 'wcrp-cardsort-tutorial-seen', 'wcrp-cardsort-newsletter-done'];

function wireReset() {
  const btn = $('#reset-btn');
  const box = $('#reset-confirm');
  const done = $('#reset-done');
  btn.addEventListener('click', () => {
    btn.hidden = true;
    box.hidden = false;
    done.textContent = '';
    $('#reset-no').focus();
  });
  $('#reset-no').addEventListener('click', () => {
    box.hidden = true;
    btn.hidden = false;
    btn.focus();
  });
  $('#reset-yes').addEventListener('click', () => {
    let ok = true;
    try {
      PHONE_KEYS.forEach((k) => localStorage.removeItem(k));
    } catch {
      ok = false;
    }
    box.hidden = true;
    btn.hidden = false;
    btn.focus();
    done.replaceChildren();
    if (!ok) {
      done.textContent = "Couldn't reset: this browser blocks site storage.";
      return;
    }
    const link = document.createElement('a');
    link.href = './';
    link.textContent = 'Open the card sort';
    done.append('This phone was reset. ', link, ' to take part again.');
  });
}

// ---------- Clear all data (online only) ----------
// Like deleting a GitHub repo: the button stays off until the phrase is typed exactly. The Apps Script
// checks the phrase again and the clear password (CLEAR_DATA_KEY, in no file), then backs up and empties
// Results and Joins. The PIN is not enough on its own: its hash is public in config.js.
const CLEAR_PHRASE = 'clear all data'; // must match CLEAR_PHRASE in apps-script.gs
const CLEAR_ERRORS = {
  bad_key: "That clear password isn't right. Nothing was cleared.",
  locked: 'Too many wrong clear passwords. Clearing is locked for 15 minutes. Nothing was cleared.',
  bad_confirm: `Type "${CLEAR_PHRASE}" exactly to confirm.`,
  not_configured: "Clearing is switched off: add CLEAR_DATA_KEY in the Apps Script's Script properties first.",
  unknown_type: 'The Apps Script is out of date: paste the new apps-script.gs and deploy a new version.',
};

function wireClear() {
  const target = saveTarget(cfg);
  const btn = $('#clear-btn');
  const form = $('#clear-form');
  const key = $('#clear-key');
  const phrase = $('#clear-phrase');
  const yes = $('#clear-yes');
  const done = $('#clear-done');
  if (target.mode !== 'online' || !target.url) {
    btn.hidden = true;
    $('#clear-offline').hidden = false;
    return;
  }

  let busy = false;
  const matches = () => phrase.value.trim() === CLEAR_PHRASE;
  const setError = (msg) => {
    $('#clear-error-text').textContent = msg;
    $('#clear-error').hidden = !msg;
  };
  const sync = () => yes.setAttribute('aria-disabled', String(busy || !matches()));
  const close = () => {
    form.hidden = true;
    btn.hidden = false;
    key.value = '';
    phrase.value = '';
    setError('');
    sync();
  };

  btn.addEventListener('click', () => {
    btn.hidden = true;
    form.hidden = false;
    done.textContent = '';
    $('#clear-count').textContent = String(lastFinished);
    sync();
    key.focus();
  });
  $('#clear-no').addEventListener('click', () => {
    if (busy) return;
    close();
    btn.focus();
  });
  phrase.addEventListener('input', () => {
    sync();
    if (matches()) setError('');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!key.value) {
      setError('Enter the clear password.');
      key.focus();
      return;
    }
    if (!matches()) {
      setError(CLEAR_ERRORS.bad_confirm);
      phrase.focus();
      return;
    }
    busy = true;
    sync();
    yes.textContent = 'Clearing…';
    setError('');
    let reply = null;
    try {
      reply = await postJson(target.url, { type: 'clear', key: key.value, confirm: phrase.value.trim() });
    } catch {
      /* handled below */
    }
    busy = false;
    yes.textContent = 'I understand, clear all data';
    sync();

    if (reply && reply.ok === true) {
      close();
      const n = Number(reply.results) || 0;
      const backups = Array.isArray(reply.backups) && reply.backups.length ? ` A copy is in the Sheet tab${reply.backups.length > 1 ? 's' : ''} ${reply.backups.map((b) => `"${b}"`).join(' and ')}.` : '';
      done.textContent = `Cleared ${n} ${n === 1 ? 'result' : 'results'} and ${Number(reply.joins) || 0} joins.${backups}`;
      btn.focus();
      load();
      return;
    }
    const err = reply && reply.error;
    setError(CLEAR_ERRORS[err] || "Couldn't reach the Sheet. Open the Sheet to check before trying again.");
    if (err === 'bad_key') {
      key.select();
      key.focus();
    }
  });
}

async function load() {
  clearTimeout(timer);
  const target = readTarget(cfg);
  if (!target.url) {
    setStatus(target.mode === 'online' ? 'Not connected: onlineEndpoint is empty in config.js.' : 'Not connected: offlineLiveEndpoint is empty in config.js.', true);
    return;
  }
  try {
    const d = await getJson(target.url);
    if (!d || d.ok !== true) throw new Error('bad reply');
    render(d);
    setStatus(`Updated ${new Date().toLocaleTimeString('en-GB')} · refreshes every 10 seconds · ${target.mode} mode`, false);
  } catch {
    setStatus("Couldn't reach the results just now. Showing the last numbers; trying again in 10 seconds.", true);
  } finally {
    timer = setTimeout(load, REFRESH_MS);
  }
}

function render(d) {
  const finished = Number(d.finished) || 0;
  const min = Number(d.minResponses) || Number(cfg.liveMinResponses) || 5;
  $('#t-joined').textContent = Number(d.joined) || 0;
  $('#t-sorting').textContent = Number(d.sorting) || 0;
  $('#t-finished').textContent = finished;

  const counts = Array.isArray(d.counts) ? d.counts : Array.isArray(d.top) ? d.top : [];
  lastCounts = counts;
  lastFinished = finished;
  const ready = counts.length > 0;
  $('#table-wrap').hidden = !ready;
  $('#csv-btn').hidden = !ready;
  $('#counts-note').textContent = ready
    ? `${counts.length} values chosen at least once, by ${finished} ${finished === 1 ? 'person' : 'people'}.`
    : `Counts appear once ${min} people have finished (${Math.max(0, min - finished)} to go), so no one can be identified from the first few answers.`;
  if (!ready) return;

  const max = Math.max(...counts.map((c) => Number(c.count) || 0), 1);
  const rows = counts.map((c, i) => {
    const tr = document.createElement('tr');
    const pct = finished ? Math.round((Number(c.count) / finished) * 100) : 0;
    const cells = [String(i + 1), String(c.value), String(c.count), `${pct}%`];
    cells.forEach((text, j) => {
      const td = document.createElement('td');
      td.textContent = text;
      if (j >= 2) td.className = 'num';
      if (j === 1) {
        const bar = document.createElement('span');
        bar.className = 'bar';
        bar.style.width = `${(Number(c.count) / max) * 100}%`;
        bar.setAttribute('aria-hidden', 'true');
        td.append(bar);
      }
      tr.append(td);
    });
    return tr;
  });
  $('#counts-body').replaceChildren(...rows);
}

function renderLinks() {
  const target = readTarget(cfg);
  const items = [];
  const link = (href, text, external) => {
    const a = document.createElement('a');
    a.href = href;
    a.textContent = text;
    if (external) {
      a.target = '_blank';
      a.rel = 'noopener';
    }
    return a;
  };
  if (target.mode === 'online') {
    if (/^https:\/\//.test(String(cfg.sheetUrl || ''))) items.push(link(cfg.sheetUrl, 'Open the Google Sheet (all rows)', true));
    else items.push(document.createTextNode('All rows are in the "Database" Google Sheet. Add its link as sheetUrl in config.js for a shortcut here.'));
  } else {
    items.push(link('/api/results.csv', 'Download results.csv (all rows)', false));
    items.push(link('/api/joins.csv', 'Download joins.csv', false));
  }
  $('#data-links').replaceChildren(
    ...items.map((node) => {
      const li = document.createElement('li');
      li.append(node);
      return li;
    })
  );
}

function downloadCsv() {
  const esc = (v) => (/[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const lines = ['rank,value,people,percent_of_finished'];
  lastCounts.forEach((c, i) => {
    const pct = lastFinished ? Math.round((Number(c.count) / lastFinished) * 100) : 0;
    lines.push([i + 1, esc(c.value), c.count, pct].join(','));
  });
  const url = URL.createObjectURL(new Blob([`﻿${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `value-counts-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function setStatus(text, warn) {
  const el = $('#status');
  if (el.textContent !== text) el.textContent = text;
  el.classList.toggle('is-warning', Boolean(warn));
}
