// Family Home: shared family tasks, weekly schedule, dinner planner and grocery list.
// Uses Firebase Firestore when config.js has a config, otherwise a local "demo mode".

const FB_VERSION = '13.5.0';
const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// Safe storage (falls back to memory if the browser blocks localStorage).
const LS = (() => {
  try { localStorage.setItem('fh_t', '1'); localStorage.removeItem('fh_t'); return localStorage; }
  catch { const m = {}; return { getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } }; }
})();

const prefs = {
  get name() { return LS.getItem('fh_name') || ''; },
  set name(v) { LS.setItem('fh_name', v); },
  get family() { return LS.getItem('fh_family') || ''; },
  set family(v) { LS.setItem('fh_family', v); },
  get tab() { const t = LS.getItem('fh_tab'); return ['today', 'week', 'dinners', 'groceries'].includes(t) ? t : 'today'; },
  set tab(v) { LS.setItem('fh_tab', v); },
  get filter() { return LS.getItem('fh_filter') || 'all'; },
  set filter(v) { LS.setItem('fh_filter', v); },
  get seen() { return +(LS.getItem('fh_seen') || 0); },
  set seen(v) { LS.setItem('fh_seen', String(v)); },
};

// ---------- storage backends ----------

function demoStore(family) {
  const key = k => `fh_demo_${family}_${k}`;
  const subs = {};
  const read = k => JSON.parse(LS.getItem(key(k)) || '[]');
  const write = (k, arr) => { LS.setItem(key(k), JSON.stringify(arr)); (subs[k] || []).forEach(cb => cb(arr)); };
  return {
    demo: true,
    subscribe(k, cb) { (subs[k] ||= []).push(cb); cb(read(k)); },
    async set(k, id, obj, merge = false) { const old = read(k).find(x => x.id === id); const a = read(k).filter(x => x.id !== id); a.push({ ...(merge ? old : {}), ...obj, id }); write(k, a); },
    async add(k, obj) { const id = uid(); await this.set(k, id, obj); return id; },
    async update(k, id, patch) { write(k, read(k).map(x => x.id === id ? { ...x, ...patch } : x)); },
    async remove(k, id) { write(k, read(k).filter(x => x.id !== id)); },
  };
}

async function firebaseStore(family, config) {
  const base = `https://www.gstatic.com/firebasejs/${FB_VERSION}`;
  const { initializeApp } = await import(`${base}/firebase-app.js`);
  const fs = await import(`${base}/firebase-firestore.js`);
  const app = initializeApp(config);
  let db;
  try {
    db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
  } catch { db = fs.getFirestore(app); }
  const col = k => fs.collection(db, 'families', family, k);
  return {
    demo: false,
    subscribe(k, cb) {
      // Only load recent history / upcoming meals to stay well inside the free tier.
      let q = col(k);
      if (k === 'log') q = fs.query(q, fs.where('at', '>', Date.now() - 45 * 864e5));
      if (k === 'meals') q = fs.query(q, fs.where('date', '>=', addDays(today(), -21)));
      fs.onSnapshot(q, snap => cb(snap.docs.map(d => ({ ...d.data(), id: d.id }))),
        err => { console.error(k, err); if (err.code === 'permission-denied') rulesProblem = true; render(); });
    },
    async set(k, id, obj, merge = false) { await fs.setDoc(fs.doc(col(k), id), obj, merge ? { merge: true } : undefined); },
    async add(k, obj) { const r = await fs.addDoc(col(k), obj); return r.id; },
    async update(k, id, patch) { await fs.updateDoc(fs.doc(col(k), id), patch); },
    async remove(k, id) { await fs.deleteDoc(fs.doc(col(k), id)); },
  };
}

// ---------- date helpers ----------

const pad = n => String(n).padStart(2, '0');
const dkey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => dkey();
const parseKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return dkey(d); };
const weekStart = k => { const d = parseKey(k); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return dkey(d); };
const wd = k => parseKey(k).getDay();
const DAYS = [1, 2, 3, 4, 5, 6, 0]; // Monday first
const dayName = (d, len = 'short') => new Date(2024, 0, 7 + d).toLocaleDateString([], { weekday: len });
const fmtDay = (k, opts = { weekday: 'long', month: 'short', day: 'numeric' }) => parseKey(k).toLocaleDateString([], opts);
const fmtTime = ts => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function relDay(k) {
  const diff = Math.round((parseKey(k) - parseKey(today())) / 864e5);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return fmtDay(k, { weekday: 'short', month: 'short', day: 'numeric' });
}

// ---------- helpers ----------

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

function suggestCode() {
  const words = ['maple', 'river', 'sunny', 'cozy', 'puppy', 'oak', 'berry', 'cloud', 'pebble', 'honey'];
  return `${words[Math.random() * words.length | 0]}-home-${1000 + (Math.random() * 9000 | 0)}`;
}
const slug = n => n.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'x';
const same = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
const isMe = n => same(n, prefs.name);

const COLORS = ['#2f6f5e', '#b5562f', '#3d5a99', '#8a4f9e', '#b7791f', '#2c7a99', '#a33f5e', '#5b7a2a'];
const memberOf = name => state.members.find(m => same(m.name, name) && !m.removed);
function avatar(name, size = '') {
  const m = name && memberOf(name);
  if (m && m.icon) return `<span class="av icon ${size}" style="background:${esc(m.color || '#e4efe9')}" title="${esc(name)}">${esc(m.icon)}</span>`;
  if (!name) return `<span class="av none-av ${size}" title="Unassigned">?</span>`;
  let h = 0; for (const c of name.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `<span class="av ${size}" style="background:${COLORS[h % COLORS.length]}" title="${esc(name)}">${esc(name.trim()[0].toUpperCase())}</span>`;
}

const EMOJIS = ['🐕', '🍖', '🐈', '🗑️', '🍽️', '🧺', '🧹', '🪴', '🛏️', '🚗', '📬', '🧽', '📚', '🛒', '💊', '✅'];
const SLOTS = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', '': 'Anytime' };
const SLOT_ORDER = ['morning', 'afternoon', 'evening', ''];

// ---------- task logic ----------
// Tasks live in the "chores" collection (kept for compatibility with v1).
// { name, emoji, assignee, assign:{weekday:name}, repeat:'daily'|'days'|'once', days:[weekday], date, slot, notes,
//   overrides:{date:name}, createdBy, createdAt, lastAssignee, assignedBy, assignedAt }

const repeatOf = t => t.repeat || 'daily';
function occurs(t, k) {
  const r = repeatOf(t);
  if (r === 'once') return t.date === k;
  if (t.date && k < t.date) return false;
  if (r === 'days') return (t.days || []).includes(wd(k));
  return true;
}
const whoOn = (t, k) => (t.overrides || {})[k] ?? ((t.assign || {})[wd(k)] || t.assignee || '');
function doneOn(t, k) {
  return state.log.find(l => l.choreId === t.id && (repeatOf(t) === 'once' || (l.date || dkey(new Date(l.at))) === k));
}
function repeatLabel(t) {
  const r = repeatOf(t);
  if (r === 'once') return relDay(t.date);
  if (r === 'daily') return 'Every day';
  const d = [...(t.days || [])].sort((a, b) => DAYS.indexOf(a) - DAYS.indexOf(b));
  if (d.join() === '1,2,3,4,5') return 'Weekdays';
  if (d.join() === '6,0') return 'Weekends';
  return d.map(x => dayName(x).slice(0, 3)).join(', ');
}
const tasksOn = k => state.chores.filter(t => occurs(t, k))
  .sort((a, b) => SLOT_ORDER.indexOf(a.slot || '') - SLOT_ORDER.indexOf(b.slot || '') || (a.createdAt || 0) - (b.createdAt || 0));
const overdue = () => state.chores.filter(t => repeatOf(t) === 'once' && t.date < today() && !doneOn(t, t.date));
const newForMe = () => state.chores.filter(t => isMe(t.lastAssignee) && t.assignedBy && !isMe(t.assignedBy) && (t.assignedAt || 0) > prefs.seen);

// Everyone we know about: saved members, plus anyone seen in tasks or history.
function people() {
  const names = new Map();
  const removed = new Set(state.members.filter(m => m.removed).map(m => m.name.toLowerCase()));
  const add = n => { n = (n || '').trim(); if (n && !removed.has(n.toLowerCase()) && !names.has(n.toLowerCase())) names.set(n.toLowerCase(), n); };
  add(prefs.name);
  state.members.filter(m => !m.removed).forEach(m => add(m.name));
  state.chores.forEach(t => { add(t.assignee); Object.values(t.assign || {}).forEach(add); });
  return [...names.values()].sort((a, b) => isMe(b) - isMe(a) || a.localeCompare(b));
}
const personOptions = (sel, blank = 'Anyone') => `<option value="">${blank}</option>` +
  people().map(n => `<option ${same(n, sel) ? 'selected' : ''} value="${esc(n)}">${esc(n)}${isMe(n) ? ' (me)' : ''}</option>`).join('');

// ---------- setup screen ----------

function renderSetup() {
  const editing = !!prefs.family;
  const inviteCode = new URLSearchParams(location.search).get('family') || '';
  closeSheet();
  $app.innerHTML = `
    <div class="setup">
      <div class="logo">🏡</div>
      <h1>Family Home</h1>
      <p>Tasks, dinners and groceries, shared with your family.</p>
      <label for="name">Your name</label>
      <input id="name" autocomplete="given-name" placeholder="e.g. Alexia" value="${esc(prefs.name)}">
      <label for="family">Family code</label>
      <input id="family" autocapitalize="none" autocorrect="off" spellcheck="false" value="${esc(prefs.family || inviteCode || suggestCode())}">
      <div class="hint">Everyone in the family uses this <b>same code</b>. Keep it private, it's what lets people in.</div>
      <button class="btn big" id="go">${editing ? 'Save' : 'Start'}</button>
      ${editing ? '<button class="btn ghost big" id="cancel">Cancel</button>' : ''}
    </div>`;
  document.getElementById('go').onclick = () => {
    const name = document.getElementById('name').value.trim();
    const family = document.getElementById('family').value.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
    if (!name) return toast('Please enter your name');
    if (family.length < 6) return toast('Family code needs at least 6 letters/numbers');
    const changed = family !== prefs.family || name !== prefs.name;
    prefs.name = name; prefs.family = family;
    if (location.search) history.replaceState(null, '', location.pathname);
    changed ? location.reload() : start();
  };
  const c = document.getElementById('cancel');
  if (c) c.onclick = () => start();
}

// ---------- main app ----------

const DEFAULT_TASKS = [
  { id: 'walk-dog', name: 'Walk the dog', emoji: '🐕', slot: 'morning' },
  { id: 'feed-dog', name: 'Feed the dog', emoji: '🍖', slot: 'evening' },
];

let store, booted = false, rulesProblem = false;
let state = { chores: [], groceries: [], log: [], members: [], meals: [] };
let weekOffset = 0, mealWeekOffset = 0;

async function start() {
  if (!prefs.name || !prefs.family) return renderSetup();
  if (!store) {
    $app.innerHTML = '<div class="empty">Loading…</div>';
    try {
      store = window.FIREBASE_CONFIG ? await firebaseStore(prefs.family, window.FIREBASE_CONFIG) : demoStore(prefs.family);
    } catch (e) {
      console.error(e);
      toast('Could not connect, using this phone only');
      store = demoStore(prefs.family);
    }
    let seeded = false;
    store.subscribe('chores', list => {
      state.chores = list;
      const seedKey = `fh_seeded_${prefs.family}`;
      if (!list.length && !seeded && !LS.getItem(seedKey)) {
        seeded = true; LS.setItem(seedKey, '1');
        DEFAULT_TASKS.forEach(c => store.set('chores', c.id, { name: c.name, emoji: c.emoji, slot: c.slot, repeat: 'daily', createdAt: Date.now(), createdBy: prefs.name }));
      }
      render();
    });
    ['groceries', 'log', 'members', 'meals'].forEach(k => store.subscribe(k, list => { state[k] = list; render(); }));
    store.set('members', slug(prefs.name), { name: prefs.name, removed: false }, true).catch(() => {});
    booted = true;
  }
  render();
}

function render() {
  if (!booted) return;
  const active = document.activeElement;
  const typing = active && active.tagName === 'INPUT' && $app.contains(active) ? { id: active.id, value: active.value } : null;
  const scroll = window.scrollY;

  const tab = prefs.tab;
  const hr = new Date().getHours();
  const greet = `Good ${hr < 12 ? 'morning' : hr < 18 ? 'afternoon' : 'evening'}, ${prefs.name}`;
  const titles = { today: greet, week: 'This week', dinners: 'Dinner plan', groceries: 'Grocery list' };
  const nNew = newForMe().length;
  const openCount = state.groceries.filter(g => !g.done).length;
  $app.innerHTML = `
    <header class="hero">
      <div class="hero-top">
        <div><div class="eyebrow">${esc(fmtDay(today()))}</div><h1>${esc(titles[tab])}</h1></div>
        <button class="me" id="family-btn" aria-label="Family">${avatar(prefs.name, 'lg')}</button>
      </div>
      ${tab === 'today' ? heroSummary() : ''}
    </header>
    <main>
      ${store.demo ? '<div class="banner">Demo mode: saved on this phone only.</div>' : ''}
      ${rulesProblem ? '<div class="banner warn">Some things can\'t be saved yet: the Firebase rules need the update Claude sent.</div>' : ''}
      ${{ today: todayView, week: weekView, dinners: dinnersView, groceries: groceriesView }[tab]()}
    </main>
    ${tab === 'today' || tab === 'week' ? '<button class="fab" id="add-task" aria-label="New task">＋</button>' : ''}
    <nav>
      ${navBtn('today', ICONS.today, 'Today', nNew)}
      ${navBtn('week', ICONS.week, 'Week')}
      ${navBtn('dinners', ICONS.dinners, 'Dinners')}
      ${navBtn('groceries', ICONS.groceries, 'Groceries', openCount, true)}
    </nav>`;
  bind();
  if (typing && typing.id) {
    const el = document.getElementById(typing.id);
    if (el) { el.value = typing.value; el.focus(); }
  }
  window.scrollTo(0, scroll);
}
const svg = d => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  today: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  week: svg('<rect x="3" y="4.5" width="18" height="16.5" rx="3"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4M7.5 14h3M13.5 14h3M7.5 17.5h3"/>'),
  dinners: svg('<path d="M7 2.5v19M4 2.5v5.5a3 3 0 0 0 6 0V2.5M17.5 21.5V2.5c-2.5 1.2-3.5 4-3.5 7.5v3.5h3.5"/>'),
  groceries: svg('<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3h2.8l2.4 12.2a1.6 1.6 0 0 0 1.6 1.3h8.4a1.6 1.6 0 0 0 1.6-1.2L21 7.5H6.2"/>'),
};

function heroSummary() {
  const k = today();
  const all = tasksOn(k);
  const doneCount = all.filter(t => doneOn(t, k)).length;
  const pct = all.length ? Math.round(doneCount / all.length * 100) : 0;
  const myLeft = all.filter(t => isMe(whoOn(t, k)) && !doneOn(t, k)).length;
  const meal = state.meals.find(m => m.date === k);
  const left = all.length - doneCount;
  return `
    <div class="hero-sum">
      <div class="ring" style="--p:${pct}"><span>${pct}%</span></div>
      <div class="stats">
        <div><b>${left}</b><span>left today</span></div>
        <div><b>${myLeft}</b><span>for you</span></div>
        <div class="meal-stat" data-meal="${k}"><b>${meal?.meal ? esc(meal.meal) : '–'}</b><span>dinner</span></div>
      </div>
    </div>`;
}

const navBtn = (id, icon, label, n = 0, quiet = false) =>
  `<button data-tab="${id}" class="${prefs.tab === id ? 'active' : ''}"><span class="ico">${icon}${n ? `<i class="${quiet ? 'quiet' : ''}">${n}</i>` : ''}</span>${label}</button>`;

// ----- task row -----

function taskRow(t, k, { showDay = false, compact = false } = {}) {
  const who = whoOn(t, k);
  const done = doneOn(t, k);
  const future = k > today();
  const sub = done
    ? `<span class="ok">✓ ${esc(isMe(done.by) ? 'You' : done.by)} · ${fmtTime(done.at)}</span>`
    : [showDay ? relDay(k) : (t.slot ? SLOTS[t.slot] : ''), repeatOf(t) === 'once' ? (showDay ? '' : relDay(t.date)) : repeatLabel(t)].filter(Boolean).join(' · ');
  return `
    <div class="task ${compact ? 'compact' : ''} ${done ? 'done' : ''} ${isMe(who) && !done ? 'mine' : ''}">
      <button class="check" data-check="${esc(t.id)}" data-date="${k}" ${future ? 'disabled' : ''} aria-label="Mark done">${done ? '✓' : ''}</button>
      <div class="tile">${esc(t.emoji || '✅')}</div>
      <div class="body" data-edit="${esc(t.id)}">
        <div class="title">${esc(t.name)}${t.notes ? ' <span class="note">📝</span>' : ''}</div>
        ${compact && !done ? '' : `<div class="sub">${sub}</div>`}
      </div>
      <button class="chip ${who ? '' : 'nobody'} ${isMe(who) ? 'me-chip' : ''}" data-reassign="${esc(t.id)}" data-date="${k}" aria-label="Change who">
        ${avatar(who, 'sm')}${compact ? '' : `<span>${who ? esc(isMe(who) ? 'Me' : who) : 'Anyone'}</span>`}</button>
    </div>`;
}

function todayView() {
  const k = today();
  const mineOnly = prefs.filter === 'mine';
  const keep = t => !mineOnly || isMe(whoOn(t, k)) || !whoOn(t, k);
  const list = tasksOn(k).filter(keep);
  const od = overdue().filter(t => !mineOnly || isMe(whoOn(t, t.date)));
  const all = tasksOn(k);
  const doneCount = all.filter(t => doneOn(t, k)).length;
  const pct = all.length ? Math.round(doneCount / all.length * 100) : 0;
  const myLeft = all.filter(t => isMe(whoOn(t, k)) && !doneOn(t, k)).length;
  const fresh = newForMe();
  const meal = state.meals.find(m => m.date === k);

  const groups = SLOT_ORDER.map(s => {
    const ts = list.filter(t => (t.slot || '') === s);
    return ts.length ? `<div class="group">${SLOTS[s]}</div><div class="card">${ts.map(t => taskRow(t, k)).join('')}</div>` : '';
  }).join('');

  return `
    ${fresh.length ? `
      <div class="card new">
        <div class="new-head"><b>📬 New for you</b><button class="btn small" id="seen">Got it</button></div>
        ${fresh.map(t => `<div class="new-row">${esc(t.emoji || '')} <b>${esc(t.name)}</b> <span class="sub">from ${esc(t.assignedBy)}</span></div>`).join('')}
      </div>` : ''}
    <div class="seg">
      <button data-filter="all" class="${!mineOnly ? 'on' : ''}">Everyone</button>
      <button data-filter="mine" class="${mineOnly ? 'on' : ''}">Mine</button>
    </div>
    ${od.length ? `<div class="group late">Overdue</div><div class="card">${od.map(t => taskRow(t, t.date, { showDay: true })).join('')}</div>` : ''}
    ${groups || `<div class="empty">${mineOnly ? 'Nothing assigned to you today.' : 'No tasks today. Tap ＋ to add one.'}</div>`}`;
}

function weekView() {
  const start = addDays(today(), weekOffset * 7);
  const days = [...Array(7)].map((_, i) => addDays(start, i));
  const mineOnly = prefs.filter === 'mine';
  const label = weekOffset === 0 ? 'Next 7 days' : weekOffset < 0 ? 'Earlier' : 'Later';
  return `
    <div class="weeknav">
      <button class="btn ghost small" data-wk="-1">‹</button>
      <div><b>${label}</b><div class="sub">${fmtDay(days[0], { month: 'short', day: 'numeric' })} – ${fmtDay(days[6], { month: 'short', day: 'numeric' })}</div></div>
      <button class="btn ghost small" data-wk="1">›</button>
    </div>
    <div class="seg">
      <button data-filter="all" class="${!mineOnly ? 'on' : ''}">Everyone</button>
      <button data-filter="mine" class="${mineOnly ? 'on' : ''}">Mine</button>
    </div>
    ${days.map(k => {
      const ts = tasksOn(k).filter(t => !mineOnly || isMe(whoOn(t, k)) || !whoOn(t, k));
      const meal = state.meals.find(m => m.date === k);
      return `
        <div class="card daycard ${k === today() ? 'is-today' : ''}">
          <div class="dc-head">
            <div class="dc-date"><b>${esc(dayName(wd(k)).slice(0, 3))}</b><span>${parseKey(k).getDate()}</span></div>
            <div class="dc-meta">
              <b>${esc(relDay(k) === 'Today' || relDay(k) === 'Tomorrow' ? relDay(k) : fmtDay(k, { weekday: 'long' }))}</b>
              <span>${ts.filter(t => doneOn(t, k)).length}/${ts.length} done</span>
            </div>
            <button class="dc-meal ${meal?.meal ? '' : 'empty-meal'}" data-meal="${k}">🍽️ ${meal?.meal ? esc(meal.meal) : 'Plan dinner'}</button>
          </div>
          ${ts.map(t => taskRow(t, k, { compact: true })).join('') || '<div class="none">Nothing planned</div>'}
        </div>`;
    }).join('')}`;
}

function dinnersView() {
  const start = addDays(today(), mealWeekOffset * 7);
  const days = [...Array(7)].map((_, i) => addDays(start, i));
  const label = mealWeekOffset === 0 ? 'Next 7 days' : mealWeekOffset < 0 ? 'Earlier' : 'Later';
  return `
    <div class="weeknav">
      <button class="btn ghost small" data-mwk="-1">‹</button>
      <div><b>${label}</b><div class="sub">${fmtDay(days[0], { month: 'short', day: 'numeric' })} – ${fmtDay(days[6], { month: 'short', day: 'numeric' })} · tap a day to plan</div></div>
      <button class="btn ghost small" data-mwk="1">›</button>
    </div>
    <div class="card">
      ${days.map(k => {
        const m = state.meals.find(x => x.date === k);
        return `
          <div class="meal ${k === today() ? 'is-today' : ''}" data-meal="${k}">
            <div class="mday"><b>${k === today() ? 'Today' : esc(dayName(wd(k)).slice(0, 3))}</b><span>${parseKey(k).getDate()}</span></div>
            <div class="body">
              <div class="title ${m?.meal ? '' : 'muted'}">${m?.meal ? esc(m.meal) : 'Plan dinner…'}</div>
              ${m?.cook || m?.notes ? `<div class="sub">${m.cook ? `${esc(m.cook)} cooks` : ''}${m.cook && m.notes ? ' · ' : ''}${esc(m.notes || '')}</div>` : ''}
            </div>
            ${m?.cook ? avatar(m.cook) : ''}
          </div>`;
      }).join('')}
    </div>`;
}

function groceriesView() {
  const open = state.groceries.filter(g => !g.done).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const done = state.groceries.filter(g => g.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  const row = g => `
    <div class="item ${g.done ? 'done' : ''}" data-toggle="${esc(g.id)}">
      <div class="box">${g.done ? '✓' : ''}</div>
      <div class="label">${esc(g.name)}<span class="by">${g.done ? `got by ${esc(g.doneBy || '')}` : `added by ${esc(g.addedBy || '')}`}</span></div>
      <button class="del" data-delitem="${esc(g.id)}" aria-label="Delete">×</button>
    </div>`;
  return `
    <div class="addrow">
      <input id="newitem" placeholder="Add an item…" enterkeyhint="enter" autocomplete="off">
      <button class="btn" id="additem">Add</button>
    </div>
    ${open.length ? `<div class="card">${open.map(row).join('')}</div>` : '<div class="empty">The list is empty 🎉</div>'}
    ${done.length ? `
      <div class="group row"><span>In the cart (${done.length})</span><button class="btn ghost small" id="clear">Clear</button></div>
      <div class="card">${done.map(row).join('')}</div>` : ''}`;
}

// ---------- sheets (pop-up panels) ----------

function openSheet(html, onBind) {
  $sheet.innerHTML = `<div class="backdrop" data-close></div><div class="panel"><div class="grab"></div>${html}</div>`;
  $sheet.classList.add('open');
  document.body.classList.add('noscroll');
  $sheet.querySelectorAll('[data-close]').forEach(b => b.onclick = closeSheet);
  onBind && onBind($sheet);
}
function closeSheet() {
  $sheet.classList.remove('open'); $sheet.innerHTML = '';
  document.body.classList.remove('noscroll');
}

async function shareTask(t, who) {
  const text = `${prefs.name} asked you to: ${t.emoji || ''} ${t.name}${t.repeat === 'once' ? ` (${relDay(t.date)})` : ` (${repeatLabel(t).toLowerCase()})`}. Open Family Home: ${location.origin}${location.pathname}`;
  try {
    if (navigator.share) await navigator.share({ text });
    else { await navigator.clipboard.writeText(text); toast(`Message copied, paste it to ${who}`); }
  } catch { /* cancelled */ }
}

function taskSheet(task, presetDate) {
  const t = task || { name: '', emoji: '✅', assignee: prefs.filter === 'mine' ? prefs.name : '', repeat: 'once', date: presetDate || today(), days: [], slot: '', notes: '', assign: {} };
  const isNew = !task;
  let emoji = t.emoji || '✅';
  let repeat = repeatOf(t);
  let days = [...(t.days || [])];
  let perDay = Object.values(t.assign || {}).some(Boolean);

  const html = () => `
    <h2>${isNew ? 'New task' : 'Edit task'}</h2>
    <label>Task</label>
    <input id="t-name" value="${esc(t.name)}" placeholder="e.g. Morning walk" autocomplete="off">
    <div class="emoji-pick">${EMOJIS.map(e => `<button data-emo="${e}" class="${e === emoji ? 'sel' : ''}">${e}</button>`).join('')}</div>

    <label>Repeats</label>
    <div class="seg full" id="t-repeat">
      <button data-rep="once" class="${repeat === 'once' ? 'on' : ''}">Once</button>
      <button data-rep="daily" class="${repeat === 'daily' ? 'on' : ''}">Every day</button>
      <button data-rep="days" class="${repeat === 'days' ? 'on' : ''}">Some days</button>
    </div>
    ${repeat === 'once' ? `<label>Date</label><input type="date" id="t-date" value="${esc(t.date || today())}">` : ''}
    ${repeat === 'days' ? `
      <div class="daypick">${DAYS.map(d => `<button data-dp="${d}" class="${days.includes(d) ? 'sel' : ''}">${dayName(d).slice(0, 3)}</button>`).join('')}</div>
      <div class="presets"><button data-pre="1,2,3,4,5">Weekdays</button><button data-pre="6,0">Weekends</button></div>` : ''}

    <label>Time of day</label>
    <select id="t-slot">${SLOT_ORDER.map(s => `<option value="${s}" ${(t.slot || '') === s ? 'selected' : ''}>${SLOTS[s]}</option>`).join('')}</select>

    <label>Who's responsible</label>
    ${perDay && repeat !== 'once' ? `
      <div class="perday">${DAYS.filter(d => repeat === 'daily' || days.includes(d)).map(d => `
        <div><span>${dayName(d, 'long')}</span><select data-pd="${d}">${personOptions((t.assign || {})[d] || t.assignee)}</select></div>`).join('') || '<div class="sub">Pick the days first.</div>'}
      </div>` : `<select id="t-who">${personOptions(t.assignee)}</select>`}
    ${repeat !== 'once' ? `<label class="toggle"><input type="checkbox" id="t-perday" ${perDay ? 'checked' : ''}> Different person on different days</label>` : ''}

    <label>Notes</label>
    <textarea id="t-notes" rows="2" placeholder="Optional">${esc(t.notes || '')}</textarea>

    ${isNew ? '<label class="toggle"><input type="checkbox" id="t-send"> Send them a message about it</label>' : ''}
    <div class="actions">
      ${isNew ? '' : '<button class="btn ghost danger" id="t-del">Delete</button>'}
      <button class="btn ghost" data-close>Cancel</button>
      <button class="btn" id="t-save">Save</button>
    </div>`;

  // keep typed values when the sheet redraws
  const grab = () => {
    const v = id => document.getElementById(id);
    t.name = v('t-name')?.value ?? t.name;
    t.notes = v('t-notes')?.value ?? t.notes;
    t.slot = v('t-slot')?.value ?? t.slot;
    if (v('t-date')) t.date = v('t-date').value;
    if (v('t-who')) t.assignee = v('t-who').value;
    $sheet.querySelectorAll('[data-pd]').forEach(s => { t.assign = { ...(t.assign || {}), [s.dataset.pd]: s.value }; });
  };
  const draw = () => openSheet(html(), bindSheet);
  function bindSheet(root) {
    root.querySelectorAll('[data-emo]').forEach(b => b.onclick = () => { grab(); emoji = b.dataset.emo; draw(); });
    root.querySelectorAll('[data-rep]').forEach(b => b.onclick = () => {
      grab(); repeat = b.dataset.rep;
      if (repeat === 'days' && !days.length) days = [1, 2, 3, 4, 5];
      draw();
    });
    root.querySelectorAll('[data-dp]').forEach(b => b.onclick = () => {
      grab(); const d = +b.dataset.dp; days = days.includes(d) ? days.filter(x => x !== d) : [...days, d]; draw();
    });
    root.querySelectorAll('[data-pre]').forEach(b => b.onclick = () => { grab(); days = b.dataset.pre.split(',').map(Number); draw(); });
    const pd = document.getElementById('t-perday');
    if (pd) pd.onchange = () => {
      grab(); perDay = pd.checked;
      if (perDay) { const a = {}; DAYS.forEach(d => a[d] = (t.assign || {})[d] || t.assignee || ''); t.assign = a; }
      draw();
    };
    const del = document.getElementById('t-del');
    if (del) del.onclick = async () => {
      if (del.dataset.sure !== '1') { del.dataset.sure = '1'; del.textContent = 'Tap again to delete'; return; }
      closeSheet(); await store.remove('chores', task.id); toast('Task deleted');
    };
    document.getElementById('t-name').focus();
    document.getElementById('t-save').onclick = async () => {
      grab();
      const name = t.name.trim();
      if (!name) return toast('Give the task a name');
      if (repeat === 'days' && !days.length) return toast('Pick at least one day');
      const data = {
        name, emoji, repeat, slot: t.slot || '', notes: (t.notes || '').trim(),
        days: repeat === 'days' ? days : [],
        date: repeat === 'once' ? (t.date || today()) : (task?.date && repeatOf(task) !== 'once' ? task.date : today()),
        assign: perDay && repeat !== 'once' ? t.assign : {},
        assignee: perDay && repeat !== 'once' ? '' : (t.assignee || ''),
      };
      const newWho = data.assignee || Object.values(data.assign).find(Boolean) || '';
      const prevWho = task ? (task.assignee || Object.values(task.assign || {}).find(Boolean) || '') : '';
      if (newWho && !same(newWho, prevWho)) Object.assign(data, { lastAssignee: newWho, assignedBy: prefs.name, assignedAt: Date.now() });
      const send = document.getElementById('t-send')?.checked && newWho && !isMe(newWho);
      if (send) shareTask(data, newWho); // must run straight from the tap
      closeSheet();
      if (isNew) await store.add('chores', { ...data, createdBy: prefs.name, createdAt: Date.now() });
      else await store.update('chores', task.id, data);
      toast(isNew ? (newWho && !isMe(newWho) ? `Task given to ${newWho}` : 'Task added') : 'Saved');
    };
  }
  draw();
}

function reassignSheet(t, k) {
  const current = whoOn(t, k);
  const recurring = repeatOf(t) !== 'once';
  let scope = 'always';
  const html = () => `
    <h2>Who does it?</h2>
    <p class="sub">${esc(t.emoji || '')} ${esc(t.name)} · ${esc(relDay(k))}</p>
    ${recurring ? `
      <div class="seg full">
        <button data-scope="once" class="${scope === 'once' ? 'on' : ''}">Just ${esc(relDay(k).toLowerCase())}</button>
        <button data-scope="always" class="${scope === 'always' ? 'on' : ''}">Every time</button>
      </div>` : ''}
    <div class="people">
      ${people().map(n => `<button class="person ${same(n, current) ? 'sel' : ''}" data-person="${esc(n)}">${avatar(n)}<span>${esc(n)}${isMe(n) ? ' (me)' : ''}</span></button>`).join('')}
      <button class="person ${!current ? 'sel' : ''}" data-person="">${avatar('')}<span>Anyone</span></button>
    </div>
    <label class="toggle"><input type="checkbox" id="r-send"> Send them a message about it</label>
    <div class="actions"><button class="btn ghost" data-close>Cancel</button></div>`;
  const draw = () => openSheet(html(), root => {
    root.querySelectorAll('[data-scope]').forEach(b => b.onclick = () => { scope = b.dataset.scope; draw(); });
    root.querySelectorAll('[data-person]').forEach(b => b.onclick = async () => {
      const who = b.dataset.person;
      const send = document.getElementById('r-send').checked && who && !isMe(who);
      if (send) shareTask(t, who);
      closeSheet();
      const patch = who && !isMe(who) ? { lastAssignee: who, assignedBy: prefs.name, assignedAt: Date.now() } : {};
      if (recurring && scope === 'once') {
        patch.overrides = { ...(t.overrides || {}), [k]: who };
      } else if (recurring && Object.values(t.assign || {}).some(Boolean)) {
        // per-day schedule: change this weekday only
        patch.assign = { ...(t.assign || {}), [wd(k)]: who };
        const o = { ...(t.overrides || {})}; delete o[k]; patch.overrides = o;
      } else {
        patch.assignee = who;
        const o = { ...(t.overrides || {})}; delete o[k]; patch.overrides = o;
      }
      await store.update('chores', t.id, patch);
      toast(who ? `${isMe(who) ? 'You' : who} will do it` : 'Anyone can do it');
    });
  });
  draw();
}

function mealSheet(k) {
  const m = state.meals.find(x => x.date === k) || {};
  openSheet(`
    <h2>Dinner · ${esc(fmtDay(k))}</h2>
    <label>What's for dinner?</label>
    <input id="m-meal" value="${esc(m.meal || '')}" placeholder="e.g. Tacos" autocomplete="off">
    <label>Who cooks?</label>
    <select id="m-cook">${personOptions(m.cook, 'Not decided')}</select>
    <label>Notes</label>
    <input id="m-notes" value="${esc(m.notes || '')}" placeholder="e.g. Grandma is coming" autocomplete="off">
    <label>Ingredients to buy</label>
    <textarea id="m-ing" rows="2" placeholder="e.g. tortillas, ground beef, salsa"></textarea>
    <div class="sub">They'll be added to the grocery list when you save.</div>
    <div class="actions">
      ${m.meal ? '<button class="btn ghost danger" id="m-clear">Clear</button>' : ''}
      <button class="btn ghost" data-close>Cancel</button>
      <button class="btn" id="m-save">Save</button>
    </div>`, () => {
    document.getElementById('m-meal').focus();
    const clr = document.getElementById('m-clear');
    if (clr) clr.onclick = async () => { closeSheet(); await store.remove('meals', k); };
    document.getElementById('m-save').onclick = async () => {
      const meal = document.getElementById('m-meal').value.trim();
      const cook = document.getElementById('m-cook').value;
      const notes = document.getElementById('m-notes').value.trim();
      const ing = document.getElementById('m-ing').value.split(/[,\n]/).map(s => s.trim()).filter(Boolean);
      closeSheet();
      try {
        await store.set('meals', k, { date: k, meal, cook, notes, by: prefs.name, at: Date.now() });
        let added = 0;
        for (const name of ing) if (await addGrocery(name, true)) added++;
        toast(added ? `Saved · ${added} item${added > 1 ? 's' : ''} added to groceries` : 'Dinner saved');
      } catch { toast('Could not save: the Firebase rules need the update Claude sent'); }
    };
  });
}

const ICON_CHOICES = ['🐶', '🐱', '🦊', '🐻', '🐼', '🐨', '🦁', '🐯', '🐸', '🐵', '🦄', '🐙', '🦖', '🐢', '🐝', '🦉',
  '🐧', '🦋', '👾', '👽', '🤖', '👻', '🎃', '😎', '🤠', '🧙', '🦸', '🧜', '⚽', '🏀', '🎮', '🎸', '🌵', '🌈', '⭐', '🍕', '🍩', '🎄', '❄️', '🔥'];
const BG_CHOICES = ['#e4efe9', '#fde2d4', '#dbe7fb', '#ece0f7', '#fff1c7', '#d7f0f5', '#f8dbe4', '#e3eed2', '#24584b', '#2b3a55'];

function iconSheet(name) {
  const m = memberOf(name) || {};
  let icon = m.icon || '', color = m.color || BG_CHOICES[0];
  const draw = () => openSheet(`
    <h2>${isMe(name) ? 'Your icon' : `Icon for ${esc(name)}`}</h2>
    <div class="icon-preview"><span class="av icon xl" style="background:${esc(color)}">${icon ? esc(icon) : esc(name[0].toUpperCase())}</span><b>${esc(name)}</b></div>
    <label>Pick an icon</label>
    <div class="icon-grid">${ICON_CHOICES.map(e => `<button data-ic="${e}" class="${e === icon ? 'sel' : ''}">${e}</button>`).join('')}</div>
    <label>Background</label>
    <div class="color-row">${BG_CHOICES.map(c => `<button data-bg="${c}" class="${c === color ? 'sel' : ''}" style="background:${c}" aria-label="Colour"></button>`).join('')}</div>
    <div class="actions">
      ${m.icon ? '<button class="btn ghost" id="ic-reset">Use letter</button>' : ''}
      <button class="btn ghost" id="ic-cancel">Cancel</button>
      <button class="btn" id="ic-save">Save</button>
    </div>`, root => {
    root.querySelectorAll('[data-ic]').forEach(b => b.onclick = () => { icon = b.dataset.ic; draw(); });
    root.querySelectorAll('[data-bg]').forEach(b => b.onclick = () => { color = b.dataset.bg; draw(); });
    document.getElementById('ic-cancel').onclick = familySheet;
    const save = async (ic, col) => {
      try { await store.set('members', slug(name), { name, icon: ic, color: col, removed: false }, true); toast('Icon saved'); }
      catch { toast('Could not save the icon'); }
      familySheet();
    };
    document.getElementById('ic-save').onclick = () => { if (!icon) return toast('Pick an icon first'); save(icon, color); };
    const r = document.getElementById('ic-reset');
    if (r) r.onclick = () => save('', '');
  });
  draw();
}

function familySheet() {
  const link = `${location.origin}${location.pathname}?family=${encodeURIComponent(prefs.family)}`;
  openSheet(`
    <h2>Family</h2>
    <div class="people list">
      ${people().map(n => `
        <div class="person"><button class="pick-icon" data-icon-for="${esc(n)}" aria-label="Change icon">${avatar(n)}<span class="edit-dot">✎</span></button>
          <span>${esc(n)}${isMe(n) ? ' (me)' : ''}</span>
          ${isMe(n) ? `<button class="btn ghost small" data-icon-for="${esc(n)}">My icon</button>` : `<button class="del" data-delmember="${esc(n)}" aria-label="Remove">×</button>`}</div>`).join('')}
    </div>
    <div class="addrow">
      <input id="newmember" placeholder="Add someone, e.g. Alexia" autocomplete="off">
      <button class="btn" id="addmember">Add</button>
    </div>
    <div class="invite">
      <b>Invite the family</b>
      <div class="sub">Family code: <b>${esc(prefs.family)}</b>. Send them this link, it fills in the code for them.</div>
      <button class="btn ghost" id="invite">Send invite link</button>
    </div>
    <div class="actions">
      <button class="btn ghost" id="profile">Change my name / code</button>
      <button class="btn" data-close>Done</button>
    </div>`, () => {
    const add = async () => {
      const inp = document.getElementById('newmember');
      const name = inp.value.trim(); if (!name) return;
      inp.value = '';
      try { await store.set('members', slug(name), { name, removed: false, joinedAt: Date.now() }, true); toast(`${name} added`); familySheet(); }
      catch { toast('Could not save: the Firebase rules need the update Claude sent'); }
    };
    document.getElementById('addmember').onclick = add;
    document.getElementById('newmember').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
    document.querySelectorAll('[data-delmember]').forEach(b => b.onclick = async () => {
      const name = b.dataset.delmember;
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Remove?'; b.classList.add('sure'); return; }
      await store.set('members', slug(name), { name, removed: true }, true).catch(() => toast('Could not remove'));
      familySheet();
    });
    document.getElementById('invite').onclick = async () => {
      const text = `Join our Family Home app (tasks, dinners, groceries). Open this link, type your name, and add it to your home screen: ${link}`;
      try {
        if (navigator.share) await navigator.share({ text });
        else { await navigator.clipboard.writeText(text); toast('Invite copied'); }
      } catch { /* cancelled */ }
    };
    document.getElementById('profile').onclick = renderSetup;
    document.querySelectorAll('[data-icon-for]').forEach(b => b.onclick = () => iconSheet(b.dataset.iconFor));
  });
}

// ---------- groceries ----------

async function addGrocery(name, quiet = false) {
  const same_ = state.groceries.find(g => same(g.name, name));
  if (same_ && !same_.done) { if (!quiet) toast(`${same_.name} is already on the list`); return false; }
  if (same_) { await store.update('groceries', same_.id, { done: false, addedBy: prefs.name, createdAt: Date.now() }); return true; }
  await store.add('groceries', { name, done: false, addedBy: prefs.name, createdAt: Date.now() });
  return true;
}

// ---------- events ----------

function bind() {
  document.getElementById('family-btn').onclick = familySheet;
  document.querySelectorAll('nav button').forEach(b => b.onclick = () => { prefs.tab = b.dataset.tab; window.scrollTo(0, 0); render(); });
  document.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => { prefs.filter = b.dataset.filter; render(); });
  document.querySelectorAll('[data-wk]').forEach(b => b.onclick = () => { weekOffset += +b.dataset.wk; render(); });
  document.querySelectorAll('[data-mwk]').forEach(b => b.onclick = () => { mealWeekOffset += +b.dataset.mwk; render(); });
  const addBtn = document.getElementById('add-task');
  if (addBtn) addBtn.onclick = () => taskSheet(null);
  const seen = document.getElementById('seen');
  if (seen) seen.onclick = () => { prefs.seen = Date.now(); render(); };

  document.querySelectorAll('[data-check]').forEach(b => b.onclick = async () => {
    const t = state.chores.find(x => x.id === b.dataset.check); if (!t) return;
    const k = b.dataset.date;
    const done = doneOn(t, k);
    if (done) { await store.remove('log', done.id); return toast('Marked not done'); }
    await store.add('log', { choreId: t.id, date: k, by: prefs.name, at: Date.now() });
    toast(`${t.emoji || '✅'} ${t.name} done!`);
  });
  document.querySelectorAll('[data-edit]').forEach(el => el.onclick = () => {
    const t = state.chores.find(x => x.id === el.dataset.edit); if (t) taskSheet(t);
  });
  document.querySelectorAll('[data-reassign]').forEach(b => b.onclick = () => {
    const t = state.chores.find(x => x.id === b.dataset.reassign); if (t) reassignSheet(t, b.dataset.date);
  });
  document.querySelectorAll('[data-meal]').forEach(el => el.onclick = () => mealSheet(el.dataset.meal));

  // groceries
  const inp = document.getElementById('newitem');
  if (inp) {
    const go = async () => { const name = inp.value.trim(); if (!name) return; inp.value = ''; await addGrocery(name); inp.focus(); };
    document.getElementById('additem').onclick = go;
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
  }
  document.querySelectorAll('[data-toggle]').forEach(el => el.onclick = () => {
    const g = state.groceries.find(x => x.id === el.dataset.toggle); if (!g) return;
    store.update('groceries', g.id, g.done ? { done: false } : { done: true, doneBy: prefs.name, doneAt: Date.now() });
  });
  document.querySelectorAll('[data-delitem]').forEach(b => b.onclick = e => { e.stopPropagation(); store.remove('groceries', b.dataset.delitem); });
  const clear = document.getElementById('clear');
  if (clear) clear.onclick = () => state.groceries.filter(g => g.done).forEach(g => store.remove('groceries', g.id));
}

// Refresh at midnight / when the app comes back to the front.
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

start();
