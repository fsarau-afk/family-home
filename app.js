// Family Home: shared chores + grocery list.
// Uses Firebase Firestore when config.js has a config, otherwise a local "demo mode".

const FB_VERSION = '13.5.0';
const $app = document.getElementById('app');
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
  get tab() { return LS.getItem('fh_tab') || 'chores'; },
  set tab(v) { LS.setItem('fh_tab', v); },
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
    async set(k, id, obj) { const a = read(k).filter(x => x.id !== id); a.push({ ...obj, id }); write(k, a); },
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
      // Only load the last 30 days of chore history to stay well inside the free tier.
      const q = k === 'log' ? fs.query(col(k), fs.where('at', '>', Date.now() - 30 * 864e5)) : col(k);
      fs.onSnapshot(q, snap => cb(snap.docs.map(d => ({ ...d.data(), id: d.id }))),
        err => { console.error(err); toast('Sync problem: ' + (err.code || err.message)); });
    },
    async set(k, id, obj) { await fs.setDoc(fs.doc(col(k), id), obj); },
    async add(k, obj) { const r = await fs.addDoc(col(k), obj); return r.id; },
    async update(k, id, patch) { await fs.updateDoc(fs.doc(col(k), id), patch); },
    async remove(k, id) { await fs.deleteDoc(fs.doc(col(k), id)); },
  };
}

// ---------- helpers ----------

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

function when(ts) {
  if (!ts) return '';
  const d = new Date(ts), now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const startOf = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `yesterday ${time}`;
  if (days < 7) return `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
const isToday = ts => ts && new Date(ts).toDateString() === new Date().toDateString();

function suggestCode() {
  const words = ['maple', 'river', 'sunny', 'cozy', 'puppy', 'oak', 'berry', 'cloud', 'pebble', 'honey'];
  return `${words[Math.random() * words.length | 0]}-home-${1000 + (Math.random() * 9000 | 0)}`;
}

// ---------- setup screen ----------

function renderSetup() {
  const editing = !!prefs.family;
  $app.innerHTML = `
    <div class="setup">
      <h1>🏡 Family Home</h1>
      <p>Chores and groceries, shared with your family.</p>
      <label for="name">Your name</label>
      <input id="name" autocomplete="given-name" placeholder="e.g. Joe" value="${esc(prefs.name)}">
      <label for="family">Family code</label>
      <input id="family" autocapitalize="none" autocorrect="off" spellcheck="false" value="${esc(prefs.family || suggestCode())}">
      <div class="hint">Everyone in the family types this <b>same code</b> on their phone. Keep it private, it's what lets people in.</div>
      <button class="btn" id="go">${editing ? 'Save' : 'Start'}</button>
      ${editing ? '<button class="btn ghost" id="cancel" style="margin-top:10px">Cancel</button>' : ''}
    </div>`;
  document.getElementById('go').onclick = () => {
    const name = document.getElementById('name').value.trim();
    const family = document.getElementById('family').value.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
    if (!name) return toast('Please enter your name');
    if (family.length < 6) return toast('Family code needs at least 6 letters/numbers');
    const changed = family !== prefs.family;
    prefs.name = name; prefs.family = family;
    changed ? location.reload() : start();
  };
  const c = document.getElementById('cancel');
  if (c) c.onclick = () => start();
}

// ---------- main app ----------

const DEFAULT_CHORES = [
  { id: 'walk-dog', name: 'Walk the dog', emoji: '🐕' },
  { id: 'feed-dog', name: 'Feed the dog', emoji: '🍖' },
];
const EMOJIS = ['🐕', '🍖', '🐈', '🗑️', '🍽️', '🧺', '🧹', '🪴', '🛏️', '🚗', '📬', '🧽', '✅'];

let store, state = { chores: [], groceries: [], log: [] }, openChore = null, booted = false;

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
        DEFAULT_CHORES.forEach(c => store.set('chores', c.id, { name: c.name, emoji: c.emoji, createdAt: Date.now() }));
      }
      render();
    });
    store.subscribe('groceries', list => { state.groceries = list; render(); });
    store.subscribe('log', list => { state.log = list; render(); });
    booted = true;
  }
  render();
}

function render() {
  if (!booted) return;
  // Don't wipe what the user is typing.
  const active = document.activeElement;
  const typing = active && active.tagName === 'INPUT' ? { id: active.id, value: active.value } : null;

  const tab = prefs.tab;
  $app.innerHTML = `
    <header>
      <h1>${tab === 'chores' ? 'Chores' : 'Groceries'}</h1>
      <button class="who" id="who">👤 ${esc(prefs.name)} · ${esc(prefs.family)}</button>
    </header>
    <main>
      ${store.demo ? '<div class="banner">Demo mode: saved on this phone only. Sharing turns on once Firebase is set up.</div>' : ''}
      ${tab === 'chores' ? choresView() : groceriesView()}
    </main>
    <nav>
      <button data-tab="chores" class="${tab === 'chores' ? 'active' : ''}"><span>🐾</span>Chores</button>
      <button data-tab="groceries" class="${tab === 'groceries' ? 'active' : ''}"><span>🛒</span>Groceries${openCount() ? ` (${openCount()})` : ''}</button>
    </nav>`;
  bind();

  if (typing && typing.id) {
    const el = document.getElementById(typing.id);
    if (el) { el.value = typing.value; el.focus(); }
  }
}

const openCount = () => state.groceries.filter(g => !g.done).length;

function choresView() {
  const chores = [...state.chores].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const logFor = id => state.log.filter(l => l.choreId === id).sort((a, b) => b.at - a.at);
  const items = chores.map(c => {
    const hist = logFor(c.id);
    const last = hist[0];
    const lastTxt = last ? `${esc(last.by)} · ${when(last.at)}` : 'Not done yet';
    const todayCount = hist.filter(h => isToday(h.at)).length;
    return `
      <div class="card ${openChore === c.id ? 'open' : ''}">
        <div class="chore" data-open="${esc(c.id)}">
          <div class="emoji">${esc(c.emoji || '✅')}</div>
          <div class="info">
            <div class="name">${esc(c.name)}</div>
            <div class="last ${isToday(last?.at) ? 'today' : ''}">${lastTxt}${todayCount > 1 ? ` · ${todayCount}× today` : ''}</div>
          </div>
          <button class="btn" data-done="${esc(c.id)}">Done ✓</button>
        </div>
        <div class="history">
          ${hist.slice(0, 7).map(h => `<div class="row"><span>${esc(h.by)}</span><span>${when(h.at)}</span></div>`).join('') || '<div>No history yet.</div>'}
          <div class="actions">
            ${last ? `<button class="btn ghost small" data-undo="${esc(last.id)}">Undo last</button>` : ''}
            <button class="btn ghost small" data-delchore="${esc(c.id)}" style="color:var(--warn)">Remove chore</button>
          </div>
        </div>
      </div>`;
  }).join('');
  return `
    ${items || '<div class="empty">No chores yet. Add one below.</div>'}
    <div class="section-title">Add a chore</div>
    <div class="emoji-pick" id="emojis">${EMOJIS.map((e, i) => `<button data-emoji="${e}" class="${i === newEmojiIdx ? 'sel' : ''}">${e}</button>`).join('')}</div>
    <div class="addrow">
      <input id="newchore" placeholder="e.g. Take out trash" enterkeyhint="done">
      <button class="btn" id="addchore">Add</button>
    </div>`;
}
let newEmojiIdx = EMOJIS.length - 1;

function groceriesView() {
  const open = state.groceries.filter(g => !g.done).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const done = state.groceries.filter(g => g.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  const row = g => `
    <div class="item ${g.done ? 'done' : ''}" data-toggle="${esc(g.id)}">
      <div class="box">${g.done ? '✓' : ''}</div>
      <div class="label">${esc(g.name)}<div class="by">${g.done ? `got by ${esc(g.doneBy || '')}` : `added by ${esc(g.addedBy || '')}`}</div></div>
      <button class="del" data-delitem="${esc(g.id)}" aria-label="Delete">×</button>
    </div>`;
  return `
    <div class="addrow">
      <input id="newitem" placeholder="Add an item…" enterkeyhint="enter" autocomplete="off">
      <button class="btn" id="additem">Add</button>
    </div>
    ${open.length ? `<div class="card">${open.map(row).join('')}</div>` : '<div class="empty">The list is empty 🎉</div>'}
    ${done.length ? `
      <div class="section-title"><span>In the cart (${done.length})</span><button class="btn ghost small" id="clear">Clear</button></div>
      <div class="card">${done.map(row).join('')}</div>` : ''}`;
}

function bind() {
  document.getElementById('who').onclick = renderSetup;
  document.querySelectorAll('nav button').forEach(b => b.onclick = () => { prefs.tab = b.dataset.tab; openChore = null; render(); });

  // chores
  document.querySelectorAll('[data-done]').forEach(b => b.onclick = async e => {
    e.stopPropagation();
    const id = b.dataset.done;
    const c = state.chores.find(x => x.id === id);
    await store.add('log', { choreId: id, by: prefs.name, at: Date.now() });
    toast(`${c?.emoji || '✅'} ${c?.name || 'Chore'} done!`);
  });
  document.querySelectorAll('[data-open]').forEach(el => el.onclick = () => {
    openChore = openChore === el.dataset.open ? null : el.dataset.open; render();
  });
  document.querySelectorAll('[data-undo]').forEach(b => b.onclick = async () => { await store.remove('log', b.dataset.undo); toast('Undone'); });
  document.querySelectorAll('[data-delchore]').forEach(b => b.onclick = async () => {
    const c = state.chores.find(x => x.id === b.dataset.delchore);
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = `Tap again to remove ${c?.name || ''}`; return; }
    await store.remove('chores', b.dataset.delchore); openChore = null;
  });
  document.querySelectorAll('[data-emoji]').forEach(b => b.onclick = () => {
    newEmojiIdx = EMOJIS.indexOf(b.dataset.emoji);
    document.querySelectorAll('[data-emoji]').forEach(x => x.classList.toggle('sel', x === b));
  });
  const addChore = async () => {
    const inp = document.getElementById('newchore');
    const name = inp.value.trim(); if (!name) return;
    inp.value = '';
    await store.add('chores', { name, emoji: EMOJIS[newEmojiIdx], createdAt: Date.now() });
  };
  bindAdd('newchore', 'addchore', addChore);

  // groceries
  const addItem = async () => {
    const inp = document.getElementById('newitem');
    const name = inp.value.trim(); if (!name) return;
    inp.value = '';
    const same = state.groceries.find(g => g.name.toLowerCase() === name.toLowerCase());
    if (same && !same.done) return toast(`${same.name} is already on the list`);
    if (same) return store.update('groceries', same.id, { done: false, addedBy: prefs.name, createdAt: Date.now() });
    await store.add('groceries', { name, done: false, addedBy: prefs.name, createdAt: Date.now() });
  };
  bindAdd('newitem', 'additem', addItem);
  document.querySelectorAll('[data-toggle]').forEach(el => el.onclick = () => {
    const g = state.groceries.find(x => x.id === el.dataset.toggle); if (!g) return;
    store.update('groceries', g.id, g.done ? { done: false } : { done: true, doneBy: prefs.name, doneAt: Date.now() });
  });
  document.querySelectorAll('[data-delitem]').forEach(b => b.onclick = e => { e.stopPropagation(); store.remove('groceries', b.dataset.delitem); });
  const clear = document.getElementById('clear');
  if (clear) clear.onclick = () => state.groceries.filter(g => g.done).forEach(g => store.remove('groceries', g.id));
}

function bindAdd(inputId, btnId, fn) {
  const inp = document.getElementById(inputId), btn = document.getElementById(btnId);
  if (!inp) return;
  btn.onclick = () => { fn(); inp.focus(); };
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); fn(); } };
}

start();
