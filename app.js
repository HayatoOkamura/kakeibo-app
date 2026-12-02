import { firebaseConfig } from './config.js';

const APP_VERSION = '1.3.0';
const FIREBASE_VERSION = '13.3.0';
const IS_DEMO = !firebaseConfig.apiKey || firebaseConfig.apiKey.startsWith('YOUR');

/* =========================================================
   定義
   ========================================================= */
const TYPES = {
  fixed:    { label: '固定費', color: 'var(--c-fixed)' },
  variable: { label: '変動費', color: 'var(--c-variable)' },
  special:  { label: '特別費', color: 'var(--c-special)' },
  unset:    { label: '未設定', color: 'var(--c-unset)' },
};
const TYPE_KEYS = ['fixed', 'variable', 'special'];

// マネーフォワードMEの大項目の並び順
const LARGE_ORDER = ['食費', '日用品', '趣味・娯楽', '交際費', '交通費', '衣服・美容', '健康・医療', '自動車',
  '教養・教育', '特別な支出', '現金・カード', '水道・光熱費', '通信費', '住宅', '税・社会保障', '保険', 'その他', '未分類'];

// 初めて出てきたカテゴリの仮の分類（あとで分類画面から変更できます）
const DEFAULT_BY_LARGE = {
  '住宅': 'fixed', '水道・光熱費': 'fixed', '通信費': 'fixed', '保険': 'fixed', '税・社会保障': 'fixed',
  '特別な支出': 'special',
};
const defaultType = (large) => (large === '未分類' ? null : (DEFAULT_BY_LARGE[large] || 'variable'));

/* =========================================================
   小物
   ========================================================= */
const $ = (sel, el = document) => el.querySelector(sel);
const pad = (n) => String(n).padStart(2, '0');
const yen = (n) => '¥' + Math.round(n).toLocaleString('ja-JP');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const catKey = (large, mid) => `${large}::${mid}`;
const splitKey = (k) => { const i = k.indexOf('::'); return [k.slice(0, i), k.slice(i + 2)]; };
const currentMonth = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const shiftMonth = (ym, diff) => {
  let [y, m] = ym.split('-').map(Number);
  m += diff;
  while (m > 12) { m -= 12; y++; }
  while (m < 1) { m += 12; y--; }
  return `${y}-${pad(m)}`;
};
const monthRange = (ym) => [`${ym}-01`, `${shiftMonth(ym, 1)}-01`];
const monthLabel = (ym) => { const [y, m] = ym.split('-').map(Number); return `${y}年${m}月`; };
const WD = ['日', '月', '火', '水', '木', '金', '土'];

const ICON = {
  chev: '<svg class="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
  upload: '<svg viewBox="0 0 24 24"><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5"/></svg>',
  file: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
  tag: '<svg viewBox="0 0 24 24"><path d="M4 6h10M4 12h16M4 18h7"/><circle cx="17" cy="6" r="2.2"/><circle cx="14" cy="18" r="2.2"/></svg>',
};

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

/* =========================================================
   CSV 読み込み
   ========================================================= */
function decodeCsv(buf) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('shift_jis').decode(buf); // マネーフォワードMEのCSVは Shift_JIS
  }
}

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQuote = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuote) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuote = false;
      } else field += c;
    } else if (c === '"') inQuote = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

function hashId(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return 'h' + (h >>> 0).toString(36);
}

// CSVの行 → 明細オブジェクト
function toRecords(rows) {
  if (!rows.length) return [];
  const head = rows[0].map((s) => s.trim());
  const find = (name) => head.findIndex((h) => h.includes(name));
  const col = {
    calc: find('計算対象'), date: find('日付'), content: find('内容'), amount: find('金額'),
    account: find('保有金融機関'), large: find('大項目'), mid: find('中項目'), memo: find('メモ'),
    transfer: find('振替'), id: head.findIndex((h) => h.toUpperCase() === 'ID'),
  };
  if (col.date < 0 || col.amount < 0 || col.large < 0) {
    throw new Error('マネーフォワードMEの家計簿CSVではないようです');
  }
  const get = (r, i) => (i >= 0 ? (r[i] ?? '').trim() : '');
  const out = [];
  for (const r of rows.slice(1)) {
    const m = get(r, col.date).match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
    if (!m) continue;
    const date = `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    const amount = Number(get(r, col.amount).replace(/[,，円¥\s]/g, ''));
    if (!Number.isFinite(amount)) continue;
    const rec = {
      date, amount,
      content: get(r, col.content),
      account: get(r, col.account),
      large: get(r, col.large) || '未分類',
      mid: get(r, col.mid) || '未分類',
      memo: get(r, col.memo),
      calc: col.calc < 0 ? true : get(r, col.calc) !== '0',
      transfer: col.transfer < 0 ? false : get(r, col.transfer) === '1',
    };
    const rawId = get(r, col.id);
    rec.id = rawId ? rawId.replace(/[/.#[\]]/g, '_') : hashId([date, rec.content, amount, rec.account].join('|'));
    out.push(rec);
  }
  return out;
}

/* =========================================================
   データ保存（Firebase）
   ========================================================= */
async function createFirebaseStore() {
  const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/`;
  const [appMod, authMod, fs] = await Promise.all([
    import(base + 'firebase-app.js'),
    import(base + 'firebase-auth.js'),
    import(base + 'firebase-firestore.js'),
  ]);
  const app = appMod.initializeApp(firebaseConfig);
  const auth = authMod.getAuth(app);
  let db;
  try {
    db = fs.initializeFirestore(app, {
      localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }),
    });
  } catch {
    db = fs.getFirestore(app);
  }
  const { doc, getDoc, setDoc, updateDoc, deleteField, collection, query, where, orderBy, limit, getDocs, writeBatch } = fs;
  const txCol = collection(db, 'transactions');
  const catDoc = doc(db, 'settings', 'categories');

  return {
    demo: false,
    onUser(cb) {
      authMod.getRedirectResult(auth).catch((e) => cb(null, e));
      authMod.onAuthStateChanged(auth, (u) => cb(u));
    },
    async signIn() {
      const provider = new authMod.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      try {
        await authMod.signInWithPopup(auth, provider);
      } catch (e) {
        if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) {
          await authMod.signInWithRedirect(auth, provider);
        } else throw e;
      }
    },
    signOut: () => authMod.signOut(auth),
    async isAllowed(user) {
      if (!user.email) return false;
      const snap = await getDoc(doc(db, 'allowlist', user.email));
      return snap.exists();
    },
    async getTransactions(start, end) {
      const snap = await getDocs(query(txCol, where('date', '>=', start), where('date', '<', end)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    async getLatestDate() {
      const snap = await getDocs(query(txCol, orderBy('date', 'desc'), limit(1)));
      return snap.empty ? null : snap.docs[0].data().date;
    },
    async getCategoryMap() {
      const snap = await getDoc(catDoc);
      return snap.exists() ? (snap.data().map || {}) : {};
    },
    async setCategoryTypes(obj) {
      await setDoc(catDoc, { map: obj }, { merge: true });
    },
    async setOverride(id, type) {
      await updateDoc(doc(db, 'transactions', id), { override: type || deleteField() });
    },
    // CSVの期間内を、CSVの内容と同じ状態にそろえる
    async syncRange(minDate, maxDate, txs) {
      const snap = await getDocs(query(txCol, where('date', '>=', minDate), where('date', '<=', maxDate)));
      const existing = new Set(snap.docs.map((d) => d.id));
      const incoming = new Set(txs.map((t) => t.id));
      const ops = [];
      for (const t of txs) {
        const { id, ...fields } = t;
        ops.push((b) => b.set(doc(db, 'transactions', id), fields, { merge: true }));
      }
      const removed = [...existing].filter((id) => !incoming.has(id));
      for (const id of removed) ops.push((b) => b.delete(doc(db, 'transactions', id)));
      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        ops.slice(i, i + 400).forEach((op) => op(batch));
        await batch.commit();
      }
      return {
        added: txs.filter((t) => !existing.has(t.id)).length,
        updated: txs.filter((t) => existing.has(t.id)).length,
        removed: removed.length,
      };
    },
  };
}

/* =========================================================
   データ保存（デモ：この端末のブラウザ内だけ）
   ========================================================= */
function createDemoStore() {
  const KEY = 'kakeibo-demo-v1';
  let data;
  try { data = JSON.parse(localStorage.getItem(KEY)); } catch { data = null; }
  if (!data) data = makeDemoData();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* 保存できない環境では保持しない */ } };
  let listener = () => {};
  const user = { email: 'demo@example.com', displayName: 'デモユーザー' };
  const list = () => Object.values(data.tx);

  return {
    demo: true,
    onUser(cb) { listener = cb; cb(null); },
    async signIn() { listener(user); },
    async signOut() { listener(null); },
    async isAllowed() { return true; },
    async getTransactions(start, end) { return list().filter((t) => t.date >= start && t.date < end).map((t) => ({ ...t })); },
    async getLatestDate() { return list().map((t) => t.date).sort().pop() || null; },
    async getCategoryMap() { return { ...data.map }; },
    async setCategoryTypes(obj) { Object.assign(data.map, obj); save(); },
    async setOverride(id, type) {
      if (!data.tx[id]) return;
      if (type) data.tx[id].override = type; else delete data.tx[id].override;
      save();
    },
    async syncRange(minDate, maxDate, txs) {
      const inRange = list().filter((t) => t.date >= minDate && t.date <= maxDate);
      const existing = new Set(inRange.map((t) => t.id));
      const incoming = new Set(txs.map((t) => t.id));
      let added = 0, updated = 0, removed = 0;
      for (const t of txs) {
        if (existing.has(t.id)) { updated++; data.tx[t.id] = { ...data.tx[t.id], ...t }; } else { added++; data.tx[t.id] = { ...t }; }
      }
      for (const id of existing) if (!incoming.has(id)) { delete data.tx[id]; removed++; }
      save();
      return { added, updated, removed };
    },
    reset() { data = makeDemoData(); save(); },
  };
}

function makeDemoData() {
  let seed = 20261201;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const range = (lo, hi, step = 10) => Math.round((lo + rnd() * (hi - lo)) / step) * step;
  const cards = ['メインカード', 'サブカード', '電子マネー'];
  const tx = {};
  let n = 0;
  const add = (ym, day, content, amount, large, mid, account = pick(cards)) => {
    const id = `demo${++n}`;
    tx[id] = { id, date: `${ym}-${pad(Math.min(day, 28))}`, content, amount, large, mid, account, memo: '' };
  };
  for (let i = 3; i >= 1; i--) {
    const ym = shiftMonth(currentMonth(), -i);
    add(ym, 27, '家賃', 85000, '住宅', '家賃・地代', 'メイン銀行');
    add(ym, 15, '電気料金', range(6000, 9500), '水道・光熱費', '電気代', 'メインカード');
    add(ym, 18, 'ガス料金', range(3200, 5200), '水道・光熱費', 'ガス・灯油代', 'メインカード');
    if (i % 2) add(ym, 20, '水道料金', 4180, '水道・光熱費', '水道代', 'メイン銀行');
    add(ym, 10, '携帯電話料金', 4378, '通信費', '携帯電話', 'メインカード');
    add(ym, 10, '光回線', 5280, '通信費', 'インターネット', 'メインカード');
    add(ym, 25, '動画配信サービス', 1490, '通信費', '情報サービス', 'メインカード');
    add(ym, 5, '生命保険料', 8900, '保険', '生命保険', 'メイン銀行');
    for (let k = 0; k < 14; k++) add(ym, 1 + Math.floor(rnd() * 28), pick(['スーパー', 'スーパー', '八百屋', '精肉店', 'パン屋']), range(900, 5200), '食費', '食料品');
    for (let k = 0; k < 6; k++) add(ym, 1 + Math.floor(rnd() * 28), pick(['ランチ', 'カフェ', 'ラーメン店', '定食屋', '居酒屋']), range(700, 4200), '食費', '外食');
    for (let k = 0; k < 4; k++) add(ym, 1 + Math.floor(rnd() * 28), pick(['ドラッグストア', '100円ショップ', 'ホームセンター']), range(300, 3200), '日用品', pick(['日用品', 'ドラッグストア']));
    for (let k = 0; k < 4; k++) add(ym, 1 + Math.floor(rnd() * 28), 'ICカードチャージ', pick([1000, 2000, 3000]), '交通費', '電車', '電子マネー');
    add(ym, 1 + Math.floor(rnd() * 28), '書店', range(800, 3500), '趣味・娯楽', '本');
    add(ym, 1 + Math.floor(rnd() * 28), '映画館', 2000, '趣味・娯楽', '映画・音楽・ゲーム');
    add(ym, 1 + Math.floor(rnd() * 28), '洋服店', range(2900, 9800), '衣服・美容', '衣服');
    if (i === 3) add(ym, 12, '美容院', 6600, '衣服・美容', '美容院・理髪');
    if (i === 2) add(ym, 9, 'ドラム式洗濯機', 148000, '特別な支出', '家具・家電');
    if (i === 1) {
      add(ym, 16, 'ご祝儀', 30000, '交際費', '冠婚葬祭', 'メイン銀行');
      add(ym, 21, '歯科医院', 3200, '健康・医療', '病院代');
      add(ym, 23, 'ネット通販', 2480, '未分類', '未分類');
    }
  }
  const map = {};
  for (const t of Object.values(tx)) map[catKey(t.large, t.mid)] = defaultType(t.large);
  map[catKey('交際費', '冠婚葬祭')] = 'special';
  return { tx, map };
}

/* =========================================================
   状態
   ========================================================= */
const state = {
  store: null,
  user: null,
  tab: 'home',
  month: currentMonth(),
  latestMonth: currentMonth(),
  txs: [],
  prevTotal: null,
  map: {},
  open: new Set(['fixed', 'variable', 'special', 'unset']),
  sheetKey: null,
  sort: loadSort(),
  loading: false,
  lastImport: null,
};

function loadSort() {
  try { return localStorage.getItem('kakeibo-sort') || 'date-desc'; } catch { return 'date-desc'; }
}
const SORTS = {
  'date-desc':   { label: '日付が新しい順', fn: (a, b) => b.date.localeCompare(a.date) || b.amount - a.amount },
  'date-asc':    { label: '日付が古い順',   fn: (a, b) => a.date.localeCompare(b.date) || b.amount - a.amount },
  'amount-desc': { label: '金額が高い順',   fn: (a, b) => b.amount - a.amount || b.date.localeCompare(a.date) },
  'amount-asc':  { label: '金額が低い順',   fn: (a, b) => a.amount - b.amount || b.date.localeCompare(a.date) },
};

const effType = (t) => t.override || state.map[catKey(t.large, t.mid)] || 'unset';

/* =========================================================
   画面切り替え
   ========================================================= */
let currentScreen = 'loading';
function showScreen(name) {
  currentScreen = name;
  for (const s of ['loading', 'login', 'app']) $(`#screen-${s}`).hidden = s !== name;
  updateThemeColor();
}

/* ---------- テーマ（ライト / ダーク / 自動） ---------- */
const THEME_KEY = 'kakeibo-theme';
const THEMES = [['light', 'ライト'], ['dark', 'ダーク'], ['auto', '自動']];
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function getThemePref() {
  try { return localStorage.getItem(THEME_KEY) || 'light'; } catch { return 'light'; }
}
function applyTheme() {
  const pref = getThemePref();
  const theme = pref === 'auto' ? (darkQuery.matches ? 'dark' : 'light') : pref;
  document.documentElement.dataset.theme = theme;
  updateThemeColor();
}
function setThemePref(pref) {
  try { localStorage.setItem(THEME_KEY, pref); } catch { /* 保存できない環境 */ }
  applyTheme();
}
function updateThemeColor() {
  const dark = document.documentElement.dataset.theme === 'dark';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  if (currentScreen === 'app') meta.content = dark ? '#161618' : '#F26A21';
  else meta.content = dark ? '#121212' : '#FFFFFF';
}
darkQuery.addEventListener('change', () => { if (getThemePref() === 'auto') applyTheme(); });

function showLogin(msg) {
  showScreen('login');
  if (msg) $('#login-msg').textContent = msg;
  $('#login-demo').hidden = !IS_DEMO;
  $('#btn-login').disabled = false;
}

function authMessage(e) {
  const code = e && e.code;
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return '';
  if (code === 'auth/unauthorized-domain') return 'このドメインはFirebaseで許可されていません（手順書「承認済みドメイン」を確認）';
  if (code === 'auth/network-request-failed') return '通信できませんでした。電波の良い場所でもう一度お試しください';
  return 'ログインに失敗しました' + (code ? `（${code}）` : '');
}

async function handleUser(user, err) {
  if (err) { showLogin(authMessage(err)); return; }
  if (!user) { state.user = null; showLogin(); return; }
  let ok = false;
  try { ok = await state.store.isAllowed(user); } catch { ok = false; }
  if (!ok) {
    await state.store.signOut();
    showLogin(`${user.email} は利用が許可されていません`);
    return;
  }
  state.user = user;
  showScreen('app');
  await enterApp();
}

async function enterApp() {
  state.tab = 'home';
  const latest = await state.store.getLatestDate().catch(() => null);
  state.latestMonth = latest ? latest.slice(0, 7) : currentMonth();
  if (state.latestMonth > currentMonth()) state.latestMonth = currentMonth();
  state.month = state.latestMonth;
  await loadMonth();
}

async function loadMonth() {
  state.loading = true;
  render();
  try {
    const [s, e] = monthRange(state.month);
    const [ps, pe] = monthRange(shiftMonth(state.month, -1));
    const [txs, prev, map] = await Promise.all([
      state.store.getTransactions(s, e),
      state.store.getTransactions(ps, pe),
      state.store.getCategoryMap(),
    ]);
    state.txs = txs;
    state.prevTotal = prev.length ? prev.reduce((a, t) => a + t.amount, 0) : null;
    state.map = map;
  } catch (e) {
    console.error(e);
    toast('データを読み込めませんでした');
  }
  state.loading = false;
  render();
}

/* =========================================================
   描画
   ========================================================= */
function render() {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === state.tab));
  renderAppbar();
  const main = $('#main');
  main.classList.toggle('is-loading', state.loading);
  if (state.tab === 'home') main.innerHTML = renderHome();
  else if (state.tab === 'classify') main.innerHTML = renderClassify();
  else main.innerHTML = renderData();
  if (state.sheetKey) renderSheet();
}

function renderAppbar() {
  const bar = $('#appbar');
  if (state.tab === 'home') {
    const canNext = state.month < currentMonth();
    bar.innerHTML = `
      <div class="month-nav">
        <button class="mbtn" data-act="prev" aria-label="前の月">${ICON.left}</button>
        <div class="mlabel">${monthLabel(state.month)}</div>
        <button class="mbtn" data-act="next" aria-label="次の月" ${canNext ? '' : 'disabled'}>${ICON.right}</button>
      </div>`;
  } else {
    bar.innerHTML = `<div class="appbar-title">${state.tab === 'classify' ? '分類' : '設定'}</div>`;
  }
}

function groupData() {
  const groups = {};
  for (const k of [...TYPE_KEYS, 'unset']) groups[k] = { total: 0, cats: new Map() };
  for (const t of state.txs) {
    const g = groups[effType(t)];
    g.total += t.amount;
    const key = catKey(t.large, t.mid);
    const c = g.cats.get(key) || { key, large: t.large, mid: t.mid, total: 0, count: 0 };
    c.total += t.amount;
    c.count++;
    g.cats.set(key, c);
  }
  return groups;
}

function renderHome() {
  if (!state.loading && !state.txs.length) {
    return `
      <div class="band" style="padding-bottom:32px">
        <div class="hero-label">${monthLabel(state.month)}の支出</div>
        <div class="hero-amount num"><small>¥</small>0</div>
      </div>
      <div class="card empty" style="margin-top:16px">
        <div class="empty-icon">${ICON.file}</div>
        <p>この月のデータはまだありません</p>
        <button class="btn btn-primary" data-act="go-data">CSVを取り込む</button>
      </div>`;
  }
  const groups = groupData();
  const total = state.txs.reduce((a, t) => a + t.amount, 0);
  let sub = '先月のデータなし';
  if (state.prevTotal != null) {
    const diff = total - state.prevTotal;
    sub = diff === 0 ? '先月と同じ' : `先月より ${yen(Math.abs(diff))} ${diff > 0 ? '多い' : '少ない'}`;
  }
  const keys = [...TYPE_KEYS, ...(groups.unset.total > 0 ? ['unset'] : [])];
  const ratio = keys
    .filter((k) => groups[k].total > 0)
    .map((k) => `<span style="flex:${groups[k].total};background:${TYPES[k].color}"></span>`).join('');

  const rows = keys.map((k) => {
    const g = groups[k];
    const pct = total ? Math.round((g.total / total) * 100) : 0;
    const open = state.open.has(k) && g.cats.size > 0;
    const cats = [...g.cats.values()].sort((a, b) => b.total - a.total).map((c) => `
      <button class="cat-row" data-act="open-cat" data-key="${esc(c.key)}">
        <div class="cat-main">
          <div class="cat-name">${esc(c.mid === '未分類' ? c.large : c.mid)}</div>
          <div class="cat-sub">${esc(c.large)}・${c.count}件</div>
        </div>
        <div class="cat-amt num">${yen(c.total)}</div>
        ${ICON.chev}
      </button>`).join('');
    return `
      <div class="group ${open ? 'is-open' : ''}">
        <button class="group-row" data-act="toggle-group" data-type="${k}">
          <span class="dot" style="background:${TYPES[k].color}"></span>
          <span class="g-name">${TYPES[k].label}</span>
          <span class="g-pct num">${pct}%</span>
          <span class="g-amt num">${yen(g.total)}</span>
          ${ICON.chev}
        </button>
        ${open ? `<div class="cats">${cats}</div>` : ''}
      </div>`;
  }).join('');

  const unsetCount = Object.values(state.map).filter((v) => !v).length;
  const notice = unsetCount ? `
    <button class="notice" data-act="go-classify">
      <span>分類が<b>未設定</b>のカテゴリが <b>${unsetCount}件</b> あります</span>${ICON.chev}
    </button>` : '';

  return `
    <div class="band">
      <div class="hero-label">${monthLabel(state.month)}の支出</div>
      <div class="hero-amount num"><small>¥</small>${Math.round(total).toLocaleString('ja-JP')}</div>
      <div class="hero-sub">${sub}</div>
    </div>
    <div class="card overlap">
      <div class="ratio">${ratio}</div>
      ${rows}
    </div>
    ${notice}`;
}

function renderClassify() {
  const keys = Object.keys(state.map);
  if (!keys.length) {
    return `
      <div class="card empty" style="margin-top:16px">
        <div class="empty-icon">${ICON.tag}</div>
        <p>CSVを取り込むと、ここにカテゴリが表示されます</p>
        <button class="btn btn-primary" data-act="go-data">CSVを取り込む</button>
      </div>`;
  }
  const byLarge = new Map();
  for (const k of keys) {
    const [large, mid] = splitKey(k);
    if (!byLarge.has(large)) byLarge.set(large, []);
    byLarge.get(large).push({ key: k, mid, type: state.map[k] });
  }
  const order = (l) => { const i = LARGE_ORDER.indexOf(l); return i < 0 ? 99 : i; };
  const larges = [...byLarge.keys()].sort((a, b) => order(a) - order(b) || a.localeCompare(b, 'ja'));
  const unset = keys.filter((k) => !state.map[k]).length;

  const cards = larges.map((large) => {
    const items = byLarge.get(large).sort((a, b) => a.mid.localeCompare(b.mid, 'ja'));
    const rows = items.map((it) => `
      <div class="cls-row">
        <div class="cls-name">${it.type ? '' : '<span class="flag"></span>'}${esc(it.mid)}</div>
        <div class="seg">
          ${TYPE_KEYS.map((t) => `<button data-act="set-type" data-key="${esc(it.key)}" data-type="${t}" class="${it.type === t ? 'is-on' : ''}">${TYPES[t].label.replace('費', '')}</button>`).join('')}
        </div>
      </div>`).join('');
    return `
      <div class="card cls-card">
        <div class="cls-head">
          <h3>${esc(large)}</h3>
          <label class="bulk">まとめて設定
            <select data-act="bulk" data-large="${esc(large)}">
              <option value="" selected disabled>まとめて設定</option>
              ${TYPE_KEYS.map((t) => `<option value="${t}">すべて${TYPES[t].label}</option>`).join('')}
            </select>
          </label>
        </div>
        ${rows}
      </div>`;
  }).join('');

  return `
    <p class="lead">カテゴリ（中項目）ごとに、固定費・変動費・特別費のどれに入れるかを選びます。${unset ? `<br><b style="color:var(--brand-dark)">未設定が ${unset}件</b> あります（オレンジの点）。` : ''}</p>
    ${cards}
    <div style="height:16px"></div>`;
}

function renderData() {
  const r = state.lastImport;
  let result = '';
  if (r && r.error) {
    result = `<div class="card result is-error">${esc(r.error)}</div>`;
  } else if (r) {
    result = `
      <div class="card result">
        <b>取り込みが完了しました</b>
        <ul>
          <li>期間：${r.range[0].replaceAll('-', '/')} 〜 ${r.range[1].replaceAll('-', '/')}</li>
          <li>新しい明細 ${r.added}件 ／ 更新 ${r.updated}件${r.removed ? ` ／ 削除 ${r.removed}件` : ''}</li>
          ${r.newCats ? `<li>新しいカテゴリ ${r.newCats}件（仮の分類を設定しました）</li>` : ''}
        </ul>
      </div>`;
  }
  const account = state.store && state.store.demo
    ? `<div class="kv"><span>モード</span><span class="v">デモ（この端末内にのみ保存）</span></div>
       <div class="kv"><span>サンプルデータ</span><button class="link-btn" data-act="demo-reset">初期状態に戻す</button></div>`
    : `<div class="kv"><span>アカウント</span><span class="v">${esc(state.user && state.user.email)}</span></div>`;

  const pref = getThemePref();
  const themeSeg = THEMES.map(([k, label]) =>
    `<button data-act="theme" data-theme="${k}" class="${pref === k ? 'is-on' : ''}">${label}</button>`).join('');

  return `
    <div class="section-title">CSVの取り込み</div>
    <label class="drop" id="drop" style="margin-top:0">
      ${ICON.upload}
      <b>CSVファイルを選択</b>
      <span>複数のファイルをまとめて選べます</span>
      <input type="file" id="file" accept=".csv,text/csv" multiple>
    </label>
    ${result}
    <div class="section-title">CSVの用意のしかた</div>
    <div class="card howto">
      <ol>
        <li>マネーフォワードME（Web版）で「家計簿」を開く</li>
        <li>取り込みたい月に切り替える</li>
        <li>画面のいちばん下の「ダウンロード」からCSVを保存</li>
      </ol>
      <p style="margin:0 0 10px">同じ月を何度取り込んでも重複しません。振替と計算対象外の明細、収入は自動で除外します。</p>
    </div>
    <div class="section-title">表示</div>
    <div class="card">
      <div class="kv"><span>テーマ</span><div class="seg seg-theme">${themeSeg}</div></div>
    </div>
    <div class="section-title">アカウント</div>
    <div class="card">
      ${account}
      <div class="kv center"><button class="link-btn danger" data-act="logout">ログアウト</button></div>
    </div>
    <p class="foot">家計仕分け v${APP_VERSION}</p>`;
}

function renderSheet() {
  const key = state.sheetKey;
  const [large, mid] = splitKey(key);
  const sort = SORTS[state.sort] ? state.sort : 'date-desc';
  const txs = state.txs.filter((t) => catKey(t.large, t.mid) === key).sort(SORTS[sort].fn);
  if (!txs.length) { closeSheet(); return; }
  const catType = state.map[key] || 'unset';
  const total = txs.reduce((a, t) => a + t.amount, 0);
  const rows = txs.map((t) => {
    const d = new Date(t.date + 'T00:00:00');
    const ty = effType(t);
    const options = [
      `<option value="" ${!t.override ? 'selected' : ''}>カテゴリに従う（${TYPES[catType].label}）</option>`,
      ...TYPE_KEYS.map((k) => `<option value="${k}" ${t.override === k ? 'selected' : ''}>${TYPES[k].label}</option>`),
    ].join('');
    return `
      <div class="tx">
        <div class="tx-date num">${d.getMonth() + 1}/${d.getDate()}<small>${WD[d.getDay()]}</small></div>
        <div class="tx-main">
          <div class="tx-name">${esc(t.content || '（内容なし）')}</div>
          <div class="tx-sub">${esc(t.account || '')}${t.memo ? '・' + esc(t.memo) : ''}</div>
        </div>
        <div class="tx-right">
          <div class="tx-amt num">${yen(t.amount)}</div>
          <label class="pill ${t.override ? 'is-override' : ''}" style="--c:${TYPES[ty].color}">
            ${TYPES[ty].label}${ICON.down}
            <select data-act="override" data-id="${esc(t.id)}" aria-label="この明細の分類">${options}</select>
          </label>
        </div>
      </div>`;
  }).join('');

  $('#sheet-body').innerHTML = `
    <div class="sheet-head">
      <h2>${esc(mid === '未分類' ? large : mid)}</h2>
      <div class="sub">${esc(large)}・${monthLabel(state.month)}・${txs.length}件</div>
      <div class="total num">${yen(total)}</div>
    </div>
    <div class="sheet-tools">
      <p class="sheet-hint">ラベルをタップで分類を変更</p>
      <label class="sort-chip">
        <svg viewBox="0 0 24 24"><path d="M7 4v16M3.5 16.5 7 20l3.5-3.5M17 20V4M13.5 7.5 17 4l3.5 3.5"/></svg>
        <span>${SORTS[sort].label}</span>
        <select data-act="sort" aria-label="並び替え">
          ${Object.entries(SORTS).map(([k, v]) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${v.label}</option>`).join('')}
        </select>
      </label>
    </div>
    ${rows}`;
  $('#sheet').hidden = false;
}

function openSheet(key) {
  state.sheetKey = key;
  renderSheet();
}
function closeSheet() {
  state.sheetKey = null;
  $('#sheet').hidden = true;
}

/* =========================================================
   操作
   ========================================================= */
async function importFiles(files) {
  const drop = $('#drop');
  if (drop) drop.classList.add('is-busy');
  try {
    const records = [];
    for (const f of files) records.push(...toRecords(parseCsv(decodeCsv(await f.arrayBuffer()))));
    if (!records.length) throw new Error('明細が見つかりませんでした');
    const dates = records.map((r) => r.date).sort();
    const range = [dates[0], dates[dates.length - 1]];
    const expenses = new Map();
    for (const r of records) {
      if (!r.calc || r.transfer || r.amount >= 0) continue; // 支出のみ
      expenses.set(r.id, { id: r.id, date: r.date, content: r.content, amount: -r.amount, account: r.account, large: r.large, mid: r.mid, memo: r.memo });
    }
    const res = await state.store.syncRange(range[0], range[1], [...expenses.values()]);
    const map = await state.store.getCategoryMap();
    const newCats = {};
    for (const t of expenses.values()) {
      const k = catKey(t.large, t.mid);
      if (!(k in map) && !(k in newCats)) newCats[k] = defaultType(t.large);
    }
    if (Object.keys(newCats).length) await state.store.setCategoryTypes(newCats);
    state.lastImport = { ...res, range, newCats: Object.keys(newCats).length };
    const lastMonth = range[1].slice(0, 7);
    if (lastMonth > state.latestMonth) state.latestMonth = lastMonth;
    state.month = lastMonth <= currentMonth() ? lastMonth : currentMonth();
    await loadMonth();
    toast('取り込みました');
  } catch (e) {
    console.error(e);
    state.lastImport = { error: e.message || '取り込みに失敗しました' };
    render();
  }
}

async function setCategoryTypes(obj) {
  Object.assign(state.map, obj);
  render();
  try {
    await state.store.setCategoryTypes(obj);
  } catch (e) {
    console.error(e);
    toast('保存できませんでした');
  }
}

document.addEventListener('click', async (e) => {
  const tab = e.target.closest('.tab');
  if (tab) {
    state.tab = tab.dataset.tab;
    if (state.tab !== 'data') state.lastImport = null;
    render();
    window.scrollTo(0, 0);
    return;
  }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  if (act === 'prev' || act === 'next') {
    state.month = shiftMonth(state.month, act === 'prev' ? -1 : 1);
    loadMonth();
  } else if (act === 'toggle-group') {
    const k = el.dataset.type;
    state.open.has(k) ? state.open.delete(k) : state.open.add(k);
    render();
  } else if (act === 'open-cat') {
    openSheet(el.dataset.key);
  } else if (act === 'close-sheet') {
    closeSheet();
  } else if (act === 'go-data' || act === 'go-classify') {
    state.tab = act === 'go-data' ? 'data' : 'classify';
    render();
    window.scrollTo(0, 0);
  } else if (act === 'set-type') {
    setCategoryTypes({ [el.dataset.key]: el.dataset.type });
  } else if (act === 'theme') {
    setThemePref(el.dataset.theme);
    render();
  } else if (act === 'logout') {
    await state.store.signOut();
  } else if (act === 'demo-reset') {
    state.store.reset();
    state.lastImport = null;
    await enterApp();
    toast('サンプルデータに戻しました');
  }
});

document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.id === 'file' && el.files.length) {
    importFiles([...el.files]);
    el.value = '';
  } else if (el.dataset.act === 'bulk' && el.value) {
    const large = el.dataset.large;
    const obj = {};
    for (const k of Object.keys(state.map)) if (splitKey(k)[0] === large) obj[k] = el.value;
    setCategoryTypes(obj);
  } else if (el.dataset.act === 'sort') {
    state.sort = el.value;
    try { localStorage.setItem('kakeibo-sort', el.value); } catch { /* 保存できない環境 */ }
    renderSheet();
  } else if (el.dataset.act === 'override') {
    const t = state.txs.find((x) => x.id === el.dataset.id);
    if (!t) return;
    const v = el.value || null;
    if (v) t.override = v; else delete t.override;
    render();
    try {
      await state.store.setOverride(t.id, v);
    } catch (err) {
      console.error(err);
      toast('保存できませんでした');
    }
  }
});

$('#btn-login').addEventListener('click', async () => {
  $('#login-msg').textContent = '';
  $('#btn-login').disabled = true;
  try {
    await state.store.signIn();
  } catch (e) {
    showLogin(authMessage(e));
  } finally {
    $('#btn-login').disabled = false;
  }
});

/* =========================================================
   起動
   ========================================================= */
function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol !== 'https:') return;
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

async function boot() {
  applyTheme();
  registerServiceWorker();
  try {
    state.store = IS_DEMO ? createDemoStore() : await createFirebaseStore();
  } catch (e) {
    console.error(e);
    showLogin('Firebaseを読み込めませんでした。config.js と通信環境を確認してください');
    return;
  }
  state.store.onUser((user, err) => { handleUser(user, err); });
}

boot();
