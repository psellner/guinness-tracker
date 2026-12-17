import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import * as CFG from './config.js';
const { SUPABASE_URL, SUPABASE_ANON_KEY, GROUP_NAME, PINT_LITERS } = CFG;

/* ============================================================
   Einstellungen
   ============================================================ */
const BUCKET = 'photos';
const ROLLOVER_H = 6;           // Ein Abend zählt bis 6 Uhr früh
const ATTACH_WINDOW_MIN = 60;   // So lange kann man ein Foto ans letzte Guinness hängen
const FEED_PAGE = 8;
const NET_TIMEOUT_MS = 9000;    // danach gilt ein Eintrag als offline und wird gemerkt
const COLORS = ['#caa553', '#e06a52', '#5fb3a6', '#9a85e0', '#e48fb4', '#6fa8e4', '#9cc56c', '#e3a15a'];
const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const MONTHS_LONG = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const WEEKDAYS_LONG = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const LITERS = Number(PINT_LITERS) || 0.5;
const DEFAULT_PRICE = Number.isFinite(Number(CFG.DEFAULT_PRICE)) ? Number(CFG.DEFAULT_PRICE) : 5.9;
const GROUP = GROUP_NAME || 'Guinness Crew';
const APP_VERSION = window.APP_VERSION || 'dev';
const APP_BUILD = window.APP_BUILD || '';
console.info(`Sláinte v${APP_VERSION} (${APP_BUILD})`);

const configured =
  /^https:\/\//.test(SUPABASE_URL || '') && !String(SUPABASE_URL).includes('DEIN-PROJEKT') &&
  !!SUPABASE_ANON_KEY && !String(SUPABASE_ANON_KEY).startsWith('DEIN-');

const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const state = {
  session: null,
  me: null,
  profiles: new Map(),
  pubs: new Map(),
  statsYear: new Date().getFullYear(),
  installPrompt: null,
  offlineOnly: false,   // App offline gestartet, Login wird nachgeholt
  live: null,           // Realtime-Kanal
  feedHook: null,       // Live-Updates für die offene Feed-Ansicht
  lastLocalWrite: 0,
  meetups: [],          // Terminabstimmungen (Cache für Badge & Startseite)
};

const $view = document.getElementById('view');
const $tabbar = document.getElementById('tabbar');
const $toast = document.getElementById('toast');
const $modalRoot = document.getElementById('modal-root');
const $netbar = document.getElementById('netbar');

/* ============================================================
   Helfer
   ============================================================ */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#caa553');
const pintSvg = (cls = '') => `<svg class="pint ${cls}" viewBox="0 0 64 96" aria-hidden="true"><use href="#pint-glass"/></svg>`;
const fmtNum = (n, d = 0) => Number(n).toLocaleString('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtEur = (n, d = 2) => Number(n || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR', minimumFractionDigits: d, maximumFractionDigits: d });
const fmtEurShort = (n) => fmtEur(n, Math.abs(n) >= 1000 ? 0 : 2);
const sumPrice = (rows) => rows.reduce((a, r) => a + (Number(r.price) || 0), 0);
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
}));

function parsePrice(v) {
  const str = String(v ?? '').trim().replace(/\s|€/g, '').replace(',', '.');
  if (!str) return null;
  const n = Number(str);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : null;
}
const priceInput = (n) => Number(n).toFixed(2).replace('.', ',');

// kleine localStorage-Helfer (Storage kann in manchen Browsern fehlen)
function lsGet(key, fallback = null) { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } }
function lsSet(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* egal */ } }

// Persönlicher Standardpreis (pro Gerät gemerkt)
function myPrice() { const v = parsePrice(lsGet('price')); return v ?? DEFAULT_PRICE; }
function setMyPrice(n) { lsSet('price', n); }

const ICON = {
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M9 7V4.8c0-.4.4-.8.8-.8h4.4c.4 0 .8.4.8.8V7M6.5 7l.8 12.2c.1.9.8 1.8 1.8 1.8h5.8c1 0 1.7-.9 1.8-1.8L17.5 7"/></svg>',
  camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M4 8.5c0-1.1.9-2 2-2h1.8l1.4-2h5.6l1.4 2H18c1.1 0 2 .9 2 2V18c0 1.1-.9 2-2 2H6c-1.1 0-2-.9-2-2Z"/><circle cx="12" cy="13" r="3.6"/></svg>',
  share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3.5M8 7.5l4-4 4 4"/><path d="M7 11H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-1"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M12 21s-6.5-6.1-6.5-11.2A6.5 6.5 0 0 1 12 3.3a6.5 6.5 0 0 1 6.5 6.5C18.5 14.9 12 21 12 21Z"/><circle cx="12" cy="9.8" r="2.3"/></svg>',
  cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.5 4.3 4.3 0 0 0 7 18Z"/><path d="M4 4l16 16"/></svg>',
  spark: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5l1.9 5.6 5.6 1.9-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.9Z"/><path d="M18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z" opacity=".7"/></svg>',
};

// Ein "Abend" geht bis ROLLOVER_H Uhr früh
const shifted = (ts) => new Date(new Date(ts).getTime() - ROLLOVER_H * 3600e3);
const dayKey = (ts) => { const d = shifted(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
function nightStart(now = new Date()) { const d = shifted(now); d.setHours(ROLLOVER_H, 0, 0, 0); return d; }
function weekStart(now = new Date()) { const d = nightStart(now); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; }
const toLocalInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

const rtf = new Intl.RelativeTimeFormat('de', { numeric: 'auto' });
function ago(ts) {
  const s = (Date.now() - new Date(ts).getTime()) / 1000;
  if (s < 60) return 'gerade eben';
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  if (s < 7 * 86400) return rtf.format(-Math.round(s / 86400), 'day');
  const d = new Date(ts);
  return d.toLocaleDateString('de-AT', { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
const fmtDateTime = (ts) => new Date(ts).toLocaleString('de-AT', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtDay = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('de-AT', { weekday: 'short', day: 'numeric', month: 'long' }); };
const fmtShortDate = (ts) => new Date(ts).toLocaleDateString('de-AT', { day: 'numeric', month: 'short' });

let toastTimer;
function toast(msg, opts = {}) {
  clearTimeout(toastTimer);
  $toast.className = `toast show ${opts.kind || ''}`;
  $toast.innerHTML = `<span>${esc(msg)}</span>${opts.action ? `<button>${esc(opts.action.label)}</button>` : ''}`;
  if (opts.action) $toast.querySelector('button').onclick = () => { hideToast(); opts.action.fn(); };
  toastTimer = setTimeout(hideToast, opts.action ? 6000 : 2800);
}
const hideToast = () => $toast.classList.remove('show');

const isNetErr = (e) => navigator.onLine === false || /Failed to fetch|NetworkError|Load failed|network|abort|timed? ?out|ERR_INTERNET/i.test(`${e?.name || ''} ${e?.message || e || ''}`);

function errMsg(e) {
  const m = e?.message || String(e);
  if (e?.code === '23505' || /duplicate key/i.test(m)) return 'Der Name ist schon vergeben.';
  if (/Invalid login/i.test(m)) return 'E-Mail oder Passwort falsch.';
  if (/Email not confirmed/i.test(m)) return 'Bitte zuerst die E-Mail bestätigen.';
  if (/already registered/i.test(m)) return 'Diese E-Mail hat schon ein Konto – bitte anmelden.';
  if (/rate limit/i.test(m)) return 'Zu viele Versuche – bitte kurz warten.';
  if (isNetErr(e)) return 'Keine Verbindung – nochmal probieren.';
  if (/row-level security/i.test(m)) return 'Keine Berechtigung.';
  return m;
}
function fail(e) { console.error(e); toast(errMsg(e), { kind: 'error' }); }

const overlayOpen = () => !!document.querySelector('.modal-backdrop, .wrapped');

function openModal(html, { onClose, cls = '' } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `<div class="modal ${cls}" role="dialog" aria-modal="true">${html}</div>`;
  $modalRoot.append(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  let closed = false;
  const close = () => {
    if (closed) return; closed = true;
    wrap.classList.remove('open');
    setTimeout(() => { wrap.remove(); onClose?.(); }, 220);
  };
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
  return { el: wrap.querySelector('.modal'), close };
}

/* ============================================================
   Daten
   ============================================================ */
function timeoutSignal(ms = NET_TIMEOUT_MS) {
  if (AbortSignal.timeout) return AbortSignal.timeout(ms);
  const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal;
}

async function fetchAll(build, page = 1000) {
  const out = [];
  for (let from = 0; ; from += page) {
    const { data, error } = await build().range(from, from + page - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < page) return out;
  }
}

async function loadMe() {
  const uid = state.session.user.id;
  try {
    const { data, error } = await sb.from('profiles').select('*').eq('id', uid).maybeSingle();
    if (error) throw error;
    state.me = data;
    lsSet('cache:me', data);
    if (data) await loadProfiles();
  } catch (e) {
    // Offline: mit zwischengespeichertem Profil weitermachen
    const cached = lsGet('cache:me');
    if (isNetErr(e) && cached?.id === uid) { useCachedLists(); state.me = cached; return; }
    throw e;
  }
}

function useCachedLists() {
  state.profiles = new Map((lsGet('cache:profiles') || []).map((p) => [p.id, p]));
  state.pubs = new Map((lsGet('cache:pubs') || []).map((p) => [p.id, p]));
}

async function loadProfiles() {
  const [pr, pu] = await Promise.all([
    sb.from('profiles').select('id, username, color, created_at').order('username'),
    sb.from('pubs').select('id, name, created_by, lat, lng').order('name'),
  ]);
  if (pr.error) throw pr.error;
  if (pu.error) throw pu.error;
  state.profiles = new Map(pr.data.map((p) => [p.id, p]));
  state.pubs = new Map(pu.data.map((p) => [p.id, p]));
  lsSet('cache:profiles', pr.data);
  lsSet('cache:pubs', pu.data);
}

// Lädt Personen/Pubs nach, falls in den Daten jemand Neues auftaucht
async function ensureKnown(rows) {
  const unknown = rows.some((r) => (r.user_id && !state.profiles.has(r.user_id)) || (r.pub_id && !state.pubs.has(r.pub_id)));
  if (unknown) { try { await loadProfiles(); } catch { /* egal */ } }
}

const prof = (id) => state.profiles.get(id) || { id, username: 'Neu', color: '#6b625a' };
const pubName = (id) => (id ? state.pubs.get(id)?.name || 'Pub' : '');
const avatar = (p, size = '') => `<span class="avatar ${size}" style="--c:${safeColor(p.color)}">${esc((p.username || '?').trim().charAt(0).toUpperCase())}</span>`;
const photoUrl = (path) => sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;

async function addPint(fields = {}) {
  state.lastLocalWrite = Date.now();
  const { data, error } = await sb.from('pints').insert({ user_id: state.me.id, client_id: uuid(), ...fields }).select().single();
  if (error) throw error;
  return data;
}

async function deletePint(p) {
  if (p.pending) { removeFromQueue(p.client_id); return; }
  state.lastLocalWrite = Date.now();
  const { error } = await sb.from('pints').delete().eq('id', p.id);
  if (error) throw error;
  if (p.photo_path) await sb.storage.from(BUCKET).remove([p.photo_path]);
}

/* ============================================================
   Offline: Warteschlange für Guinness ohne Verbindung
   ============================================================ */
const allQueue = () => lsGet('queue', []);
const myQueue = () => (state.me ? allQueue().filter((q) => q.user_id === state.me.id) : []);
function enqueue(row) { lsSet('queue', [...allQueue(), row]); updateNetbar(); }
function removeFromQueue(clientId) { lsSet('queue', allQueue().filter((q) => q.client_id !== clientId)); updateNetbar(); }

// +1 / Nachtragen: online sofort, sonst merken und später senden
async function trackPint(fields) {
  const row = { client_id: uuid(), user_id: state.me.id, drunk_at: new Date().toISOString(), ...fields };
  state.lastLocalWrite = Date.now();
  if (navigator.onLine !== false && !state.offlineOnly) {
    try {
      const { data, error } = await sb.from('pints').insert(row).select().abortSignal(timeoutSignal()).single();
      if (error) throw error;
      return { pint: data, queued: false };
    } catch (e) {
      if (!isNetErr(e)) throw e;
    }
  }
  enqueue(row);
  return { pint: { ...row, pending: true }, queued: true };
}

let flushing = false;
async function flushQueue() {
  if (flushing || !state.me || state.offlineOnly || navigator.onLine === false) return;
  const items = myQueue();
  if (!items.length) return updateNetbar();
  flushing = true;
  let sent = 0;
  try {
    for (const item of items) {
      const { error } = await sb.from('pints')
        .upsert(item, { onConflict: 'client_id', ignoreDuplicates: true })
        .abortSignal(timeoutSignal(15000));
      if (error) {
        if (isNetErr(error)) break;
        console.error('Offline-Eintrag verworfen', error, item);
        toast(`Ein Offline-Guinness konnte nicht gespeichert werden: ${errMsg(error)}`, { kind: 'error' });
      } else sent++;
      removeFromQueue(item.client_id);
    }
  } catch (e) {
    if (!isNetErr(e)) console.error(e);
  } finally {
    flushing = false;
    updateNetbar();
  }
  if (sent) {
    toast(sent === 1 ? 'Offline-Guinness synchronisiert ✓' : `${sent} Offline-Guinness synchronisiert ✓`);
    rerender();
  }
}

function updateNetbar() {
  if (!$netbar) return;
  const offline = navigator.onLine === false || state.offlineOnly;
  const n = myQueue().length;
  if (!state.me || (!offline && !n)) { $netbar.hidden = true; document.body.classList.remove('has-netbar'); return; }
  $netbar.hidden = false;
  document.body.classList.add('has-netbar');
  $netbar.innerHTML = `${ICON.cloud}<span>${offline ? 'Offline' : 'Synchronisiere …'}${n ? ` · ${n} Guinness ${n === 1 ? 'wartet' : 'warten'}` : ''}</span>`;
}

/* ============================================================
   Live-Updates (Supabase Realtime)
   ============================================================ */
function startLive() {
  stopLive();
  if (!sb || !state.me || state.offlineOnly) return;
  state.live = sb.channel('slainte-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'pints' }, (p) => onPintChange(p))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'cheers' }, (p) => state.feedHook?.('cheer', p))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'g_ratings' }, (p) => state.feedHook?.('rating', p))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'photo_comments' }, (p) => { state.feedHook?.('comment', p); state.commentHook?.(p); })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'super_downvotes' }, (p) => state.feedHook?.('downvote', p))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'meetups' }, (p) => onMeetupChange('meetups', p))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'meetup_options' }, (p) => onMeetupChange('meetup_options', p))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'meetup_votes' }, (p) => onMeetupChange('meetup_votes', p))
    .subscribe();
}
function stopLive() {
  if (state.live) { sb.removeChannel(state.live); state.live = null; }
}

let liveTimer;
function scheduleLiveRefresh() {
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => {
    if (overlayOpen() || document.visibilityState !== 'visible') return scheduleLiveRefresh();
    const r = currentRoute();
    if (r === 'track' || r === 'stats') rerender();
  }, 900);
}

async function onPintChange({ eventType, new: row, old }) {
  const rec = row && Object.keys(row).length ? row : old || {};
  const fromMe = rec.user_id === state.me?.id;
  if (fromMe && Date.now() - state.lastLocalWrite < 4000) return; // eigene Aktion auf diesem Gerät

  if (eventType === 'INSERT' && !fromMe) {
    await ensureKnown([rec]);
    const fresh = Date.now() - new Date(rec.drunk_at).getTime() < 30 * 60e3;
    if (fresh) {
      const who = prof(rec.user_id).username;
      const where = rec.pub_id ? ` · ${pubName(rec.pub_id)}` : '';
      toast(rec.photo_path ? `${who} hat ein Foto gepostet 📸` : `${who} hat gerade ein Guinness 🍺${where}`);
    }
  }
  state.feedHook?.('pint', { eventType, rec });
  scheduleLiveRefresh();
}

/* ============================================================
   Split the G (Bewertung 1–5)
   ============================================================ */
const G_LABELS = ['', 'Daneben', 'Knapp vorbei', 'Ganz okay', 'Fast perfekt', 'Perfekt gesplittet'];
const avgOf = (list) => (list.length ? list.reduce((a, r) => a + Number(r.score), 0) / list.length : 0);
const fmtScore = (v) => fmtNum(v, 1);

function gStarsInput(selected = 0, act = 'rate') {
  return `<span class="g-stars" role="radiogroup" aria-label="Split the G">${[1, 2, 3, 4, 5].map((v) =>
    `<button type="button" class="g-star ${v <= selected ? 'on' : ''}" data-act="${act}" data-v="${v}" role="radio" aria-checked="${v === selected}" title="${G_LABELS[v]}">★</button>`).join('')}</span>`;
}

function gRow(p) {
  const own = p.user_id === state.me.id;
  const list = p.ratings.filter((r) => r.user_id !== p.user_id); // Selbstbewertungen zählen nicht
  const mine = list.find((r) => r.user_id === state.me.id)?.score || 0;
  const n = list.length;
  const names = list.map((r) => `${prof(r.user_id).username}: ${r.score}`).join(', ');
  const avg = avgOf(list);
  return `<div class="gsplit">
    <span class="g-label">Split the G</span>
    ${own
      ? `<span class="g-stars readonly" title="Dein Foto bewerten die anderen">${[1, 2, 3, 4, 5].map((v) => `<span class="g-star ${n && v <= Math.round(avg) ? 'on' : ''}">★</span>`).join('')}</span>`
      : gStarsInput(mine)}
    <span class="g-avg" title="${esc(names)}">${n ? `Ø <b>${fmtScore(avg)}</b> · ${n}` : own ? 'bewerten die anderen' : 'noch offen'}</span>
  </div>`;
}

async function saveRating(pintId, score) {
  state.lastLocalWrite = Date.now();
  const q = score
    ? sb.from('g_ratings').upsert({ pint_id: pintId, user_id: state.me.id, score }, { onConflict: 'pint_id,user_id' })
    : sb.from('g_ratings').delete().eq('pint_id', pintId).eq('user_id', state.me.id);
  const { error } = await q;
  if (error) throw error;
}

// Bewertungen in Blöcken zu je 100 Fotos laden
async function fetchRatings(pintIds) {
  const out = [];
  for (let i = 0; i < pintIds.length; i += 100) {
    const { data, error } = await sb.from('g_ratings').select('pint_id, user_id, score').in('pint_id', pintIds.slice(i, i + 100));
    if (error) throw error;
    out.push(...data);
  }
  return out;
}

/* ============================================================
   Fotos
   ============================================================ */
// Bild laden: erst createImageBitmap (dreht nach EXIF, spart Speicher), sonst klassisch über <img>
async function loadImageSource(file) {
  if (window.createImageBitmap) {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { src: bmp, w: bmp.width, h: bmp.height, done: () => bmp.close?.() };
    } catch { /* Fallback unten */ }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('decode')); img.src = url; });
  } catch (e) { URL.revokeObjectURL(url); throw e; }
  return { src: img, w: img.naturalWidth, h: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
}

const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

async function compressImage(file, maxSide = 1600, quality = 0.82) {
  try {
    const { src, w: W, h: H, done } = await loadImageSource(file);
    try {
      const scale = Math.min(1, maxSide / Math.max(W, H));
      const w = Math.max(1, Math.round(W * scale));
      const h = Math.max(1, Math.round(H * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(src, 0, 0, w, h);
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
      canvas.width = canvas.height = 0; // Speicher sofort freigeben (iOS)
      if (blob && blob.size > 0) return blob;
    } finally { done(); }
  } catch { /* Fallback unten */ }
  // Verkleinern ging nicht: Original nehmen, wenn Format und Größe passen
  if (PHOTO_TYPES[file.type] && file.size > 4096 && file.size <= 5 * 1024 * 1024) return file;
  throw new Error('Dieses Foto konnte nicht verarbeitet werden. Probier es bitte nochmal oder wähl es aus der Mediathek.');
}

async function uploadPhoto(blob) {
  const type = PHOTO_TYPES[blob.type] ? blob.type : 'image/jpeg';
  const path = `${state.me.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${PHOTO_TYPES[type]}`;
  for (let attempt = 1; ; attempt++) {
    const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: type, cacheControl: '31536000', upsert: attempt > 1 });
    if (!error) return path;
    if (attempt >= 2 || !isNetErr(error)) throw error;
    await new Promise((r) => setTimeout(r, 1500));
  }
}

// Ein festes, unsichtbares Datei-Feld im DOM: iOS verliert sonst nach der Kamera
// gelegentlich das "change"-Ereignis eines nur im Speicher erzeugten Feldes.
let photoCb = null;
const $photoInput = (() => {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  input.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
  document.body.append(input);
  const handle = () => {
    const file = input.files?.[0];
    const cb = photoCb;
    if (!file || !cb) return;
    photoCb = null;
    setTimeout(() => { input.value = ''; }, 0);
    cb(file);
  };
  input.addEventListener('change', handle);
  input.addEventListener('input', handle);
  return input;
})();

function pickPhoto(cb) {
  if (navigator.onLine === false || state.offlineOnly) return toast('Fotos brauchen eine Verbindung – das +1 geht auch offline.', { kind: 'error' });
  photoCb = cb;
  $photoInput.value = '';
  $photoInput.click();
}

function openComposer(file, { pint } = {}) {
  const preview = URL.createObjectURL(file);
  const attach = !!pint;
  const pubId = currentPub();
  const m = openModal(`
    <h2>${attach ? 'Foto zum Guinness' : 'Foto posten'}</h2>
    <img class="composer-img" src="${preview}" alt="Vorschau">
    <div class="stack">
      <label>Bildtext <input name="caption" maxlength="280" placeholder="Wo, mit wem, wie war's?"></label>
      ${attach ? '' : `<div class="row two">
        <label>Wann? <input type="datetime-local" name="when" value="${toLocalInput(new Date())}" max="${toLocalInput(new Date())}"></label>
        <label>Preis (€) <input name="price" inputmode="decimal" value="${priceInput(myPrice())}"></label>
      </div>`}
      <p class="muted small">${attach ? 'Wird an dein letztes Guinness gehängt – zählt nicht doppelt.' : `Zählt automatisch als +1 Guinness${pubId ? ` · ${esc(pubName(pubId))}` : ''}.`}</p>
      <div class="row">
        <button class="btn ghost" data-close>Abbrechen</button>
        <button class="btn primary" id="post">Posten</button>
      </div>
    </div>`, { onClose: () => URL.revokeObjectURL(preview) });

  const btn = m.el.querySelector('#post');
  btn.onclick = async () => {
    btn.disabled = true;
    btn.textContent = 'Lädt hoch …';
    let path;
    try {
      const caption = m.el.querySelector('[name=caption]').value.trim() || null;
      let price;
      if (!attach) {
        price = parsePrice(m.el.querySelector('[name=price]').value);
        if (price === null) throw new Error('Preis prüfen (z. B. 5,90)');
      }
      btn.textContent = 'Bereite Foto vor …';
      const blob = await compressImage(file);
      btn.textContent = 'Lädt hoch …';
      path = await uploadPhoto(blob);
      state.lastLocalWrite = Date.now();
      if (attach) {
        const { error } = await sb.from('pints').update({ photo_path: path, caption }).eq('id', pint.id);
        if (error) throw error;
      } else {
        const whenVal = m.el.querySelector('[name=when]').value;
        let when = whenVal ? new Date(whenVal) : new Date();
        if (when > new Date()) when = new Date();
        const recent = Date.now() - when.getTime() < 8 * 3600e3;
        await addPint({ photo_path: path, caption, drunk_at: when.toISOString(), price, pub_id: recent ? pubId : null });
      }
      m.close();
      toast(attach ? 'Foto hinzugefügt 📸' : 'Gepostet – +1 Guinness 🍺');
      navigator.vibrate?.(25);
      rerender();
    } catch (e) {
      if (path) sb.storage.from(BUCKET).remove([path]);
      fail(e);
      btn.disabled = false;
      btn.textContent = 'Posten';
    }
  };
}

/* ============================================================
   Preis & Pub auswählen
   ============================================================ */
function openPriceEditor({ title, note = '', value, onSave }) {
  const presets = [...new Set([DEFAULT_PRICE, 5.5, 6.5, 7].map((n) => Math.round(n * 100) / 100))].sort((a, b) => a - b);
  const m = openModal(`
    <h2>${esc(title)}</h2>
    <form class="stack" id="price-form">
      <label>Preis in € <input name="price" inputmode="decimal" autocomplete="off" value="${priceInput(value)}"></label>
      <div class="presets">${presets.map((n) => `<button type="button" class="preset" data-v="${n}">${fmtEur(n)}${n === DEFAULT_PRICE ? ' · Standard' : ''}</button>`).join('')}</div>
      ${note ? `<p class="muted small">${esc(note)}</p>` : ''}
      <div class="row">
        <button type="button" class="btn ghost" data-close>Abbrechen</button>
        <button class="btn primary">Speichern</button>
      </div>
    </form>`);
  const form = m.el.querySelector('#price-form');
  const input = form.price;
  setTimeout(() => { input.focus(); input.select(); }, 250);
  form.querySelectorAll('.preset').forEach((b) => { b.onclick = () => { input.value = priceInput(Number(b.dataset.v)); }; });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const v = parsePrice(input.value);
    if (v === null) return toast('Preis prüfen (z. B. 5,90)', { kind: 'error' });
    try { await onSave(v); m.close(); } catch (err) { fail(err); }
  };
}

// Aktueller Pub gilt für den laufenden Abend
function currentPub() {
  const c = lsGet('pub');
  return c && c.night === dayKey(new Date()) && state.pubs.has(c.id) ? c.id : null;
}
function setCurrentPub(id) {
  lsSet('pub', id ? { id, night: dayKey(new Date()) } : null);
  if (id) lsSet('pub-recent', [id, ...(lsGet('pub-recent', []) || []).filter((x) => x !== id)].slice(0, 12));
}

/* ---------- Standort ---------- */
const hasGeo = 'geolocation' in navigator;
async function geoPermission() {
  try { return (await navigator.permissions?.query({ name: 'geolocation' }))?.state || 'unknown'; } catch { return 'unknown'; }
}
function getPosition({ timeout = 9000, maximumAge = 120000 } = {}) {
  if (!hasGeo) return Promise.reject(new Error('Standort nicht verfügbar'));
  return new Promise((res, rej) => navigator.geolocation.getCurrentPosition(
    (p) => { state.lastPos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, at: Date.now() }; res(state.lastPos); },
    (e) => rej(new Error(e.code === 1 ? 'Standort-Zugriff nicht erlaubt (in den Browser-Einstellungen freigeben).' : 'Standort konnte nicht ermittelt werden.')),
    { enableHighAccuracy: true, timeout, maximumAge }));
}
function distM(a, b) {
  const R = 6371e3, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtDist = (m) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${fmtNum(m / 1000, m < 10000 ? 1 : 0)} km`);
const hasLoc = (p) => p && p.lat != null && p.lng != null;
function nearestPub(pos, maxM = 150) {
  let best = null;
  for (const p of state.pubs.values()) {
    if (!hasLoc(p)) continue;
    const d = distM(pos, p);
    if (!best || d < best.d) best = { pub: p, d };
  }
  return best && best.d <= Math.max(maxM, Math.min(pos.acc || 0, 300) + 40) ? best : null;
}
function mapsLink(p) {
  return isIOS()
    ? `https://maps.apple.com/?q=${encodeURIComponent(p.name)}&ll=${p.lat},${p.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
}

/* ---------- Karte (Leaflet + OpenStreetMap) ---------- */
let leafletP;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  return (leafletP ||= new Promise((res, rej) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
    document.head.append(css);
    const js = document.createElement('script');
    js.src = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
    js.onload = () => res(window.L);
    js.onerror = () => { leafletP = null; rej(new Error('Karte konnte nicht geladen werden.')); };
    document.head.append(js);
  }));
}

async function renderMap(el, points, { zoom = 16, me = null } = {}) {
  try {
    const L = await loadLeaflet();
    if (!el.isConnected) return null;
    const map = L.map(el, { zoomControl: false, scrollWheelZoom: false, attributionControl: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(map);
    const latlngs = [];
    for (const pt of points) {
      const icon = L.divIcon({
        className: 'map-pin-wrap',
        html: `<span class="map-pin ${pt.hot ? 'hot' : ''}">${pt.count != null ? `<b>${pt.count}</b>` : ''}<i></i></span>`,
        iconSize: [34, 44], iconAnchor: [17, 42],
      });
      const m = L.marker([pt.lat, pt.lng], { icon, title: pt.name }).addTo(map);
      if (pt.href) m.on('click', () => { location.hash = pt.href; });
      latlngs.push([pt.lat, pt.lng]);
    }
    if (me) {
      L.circleMarker([me.lat, me.lng], { radius: 7, color: '#efe3c8', weight: 2, fillColor: '#6fa8e4', fillOpacity: 1 }).addTo(map);
      latlngs.push([me.lat, me.lng]);
    }
    if (latlngs.length > 1) map.fitBounds(latlngs, { padding: [36, 36], maxZoom: 17 });
    else if (latlngs.length) map.setView(latlngs[0], zoom);
    setTimeout(() => map.invalidateSize(), 60);
    return map;
  } catch (e) {
    el.innerHTML = `<p class="muted small map-fail">${esc(errMsg(e))}</p>`;
    return null;
  }
}

async function createPub(name, pos = null) {
  const clean = name.trim().replace(/\s+/g, ' ');
  const existing = [...state.pubs.values()].find((p) => p.name.toLowerCase() === clean.toLowerCase());
  if (existing) return existing;
  const row = { name: clean, created_by: state.me.id, ...(pos ? { lat: pos.lat, lng: pos.lng } : {}) };
  const { data, error } = await sb.from('pubs').insert(row).select().single();
  if (error) {
    if (error.code === '23505') { await loadProfiles(); const p = [...state.pubs.values()].find((x) => x.name.toLowerCase() === clean.toLowerCase()); if (p) return p; }
    throw error;
  }
  state.pubs.set(data.id, data);
  lsSet('cache:pubs', [...state.pubs.values()]);
  return data;
}

async function updatePub(id, fields) {
  const { data, error } = await sb.from('pubs').update(fields).eq('id', id).select().single();
  if (error) throw error;
  state.pubs.set(data.id, data);
  lsSet('cache:pubs', [...state.pubs.values()]);
  return data;
}

function openPubPicker({ title = 'Wo bist du?', selectedId = null, onSelect }) {
  const recent = lsGet('pub-recent', []) || [];
  const offline = navigator.onLine === false || state.offlineOnly;
  let pos = state.lastPos && Date.now() - state.lastPos.at < 5 * 60e3 ? state.lastPos : null;
  const m = openModal(`
    <h2>${esc(title)}</h2>
    <div class="stack">
      <input name="q" placeholder="Pub suchen oder neu anlegen" autocomplete="off" autocapitalize="words">
      ${hasGeo ? `<button type="button" class="chip near" id="pk-near">${ICON.pin}<span>${pos ? 'Nach Entfernung sortiert' : 'In der Nähe suchen'}</span></button>` : ''}
      <ul class="pub-list" id="pub-list"></ul>
      <button type="button" class="btn ghost" data-close>Abbrechen</button>
    </div>`);
  const $q = m.el.querySelector('[name=q]');
  const $list = m.el.querySelector('#pub-list');
  const $near = m.el.querySelector('#pk-near');

  const render = () => {
    const q = $q.value.trim().toLowerCase();
    const all = [...state.pubs.values()]
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .map((p) => ({ p, d: pos && hasLoc(p) ? distM(pos, p) : null }))
      .sort((a, b) => {
        if (pos && (a.d != null || b.d != null)) return (a.d ?? Infinity) - (b.d ?? Infinity);
        const ra = recent.indexOf(a.p.id), rb = recent.indexOf(b.p.id);
        if (ra !== rb) return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb);
        return a.p.name.localeCompare(b.p.name, 'de');
      });
    const exact = all.some(({ p }) => p.name.toLowerCase() === q);
    $list.innerHTML = `
      ${q && !exact ? `<li class="pub-new">
        <button class="pub-opt add" data-new>${offline ? 'Neue Pubs brauchen Verbindung' : `+ „${esc($q.value.trim())}“ anlegen`}</button>
        ${hasGeo && !offline ? '<label class="check"><input type="checkbox" name="geo" checked> Mein aktueller Standort ist der Pub</label>' : ''}
      </li>` : ''}
      ${all.map(({ p, d }) => `<li class="pub-row"><button class="pub-opt ${p.id === selectedId ? 'on' : ''}" data-id="${p.id}">${ICON.pin}<span>${esc(p.name)}</span>${d != null ? `<small>${fmtDist(d)}</small>` : hasLoc(p) ? '' : '<small>kein Standort</small>'}</button><a class="pub-info" href="#/pub/${p.id}" data-close aria-label="Pub-Seite von ${esc(p.name)}">›</a></li>`).join('')}
      ${!q ? `<li><button class="pub-opt none ${!selectedId ? 'on' : ''}" data-none>Kein Pub</button></li>` : ''}
      ${!all.length && !q ? '<li class="muted small">Noch keine Pubs – tipp oben den Namen ein.</li>' : ''}`;
  };

  const locate = async () => {
    if (!$near) return;
    $near.disabled = true;
    $near.querySelector('span').textContent = 'Suche Standort …';
    try {
      pos = await getPosition();
      $near.querySelector('span').textContent = 'Nach Entfernung sortiert';
      render();
    } catch (e) {
      $near.querySelector('span').textContent = 'In der Nähe suchen';
      toast(errMsg(e), { kind: 'error' });
    } finally { $near.disabled = false; }
  };

  render();
  $q.addEventListener('input', render);
  $near?.addEventListener('click', locate);
  if (hasGeo && !pos) geoPermission().then((st) => { if (st === 'granted' && m.el.isConnected) locate(); });
  setTimeout(() => $q.focus(), 250);

  $list.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.hasAttribute('data-none')) { await onSelect(null); return m.close(); }
      if (b.hasAttribute('data-new')) {
        if (offline) return;
        if ($q.value.trim().length < 2) return toast('Name zu kurz', { kind: 'error' });
        b.disabled = true;
        let here = null;
        if (m.el.querySelector('[name=geo]')?.checked) {
          b.textContent = 'Speichere mit Standort …';
          here = pos || (await getPosition().catch((err) => { toast(`${errMsg(err)} Pub wird ohne Standort angelegt.`, { kind: 'error' }); return null; }));
        }
        const p = await createPub($q.value, here);
        await onSelect(p.id);
        return m.close();
      }
      await onSelect(Number(b.dataset.id));
      m.close();
    } catch (err) { b.disabled = false; fail(err); }
  });
}

// Vorschlag „Bist du im …?“ – nur wenn der Standort schon freigegeben ist
async function suggestPub(alive) {
  const slot = document.getElementById('pub-suggest');
  if (!slot || !hasGeo || navigator.onLine === false) return;
  const cur = currentPub();
  if (cur) {
    // gewählter Pub ohne Standort: anbieten, ihn jetzt zu speichern
    const pub = state.pubs.get(cur);
    if (!pub || hasLoc(pub) || lsGet('pub-loc-off') === `${cur}:${dayKey(new Date())}`) return;
    slot.innerHTML = `<div class="card suggest">
      <span class="attach-icon">${ICON.pin}</span>
      <span class="sg-text"><b>${esc(pub.name)}</b> hat noch keinen Standort.<small>Jetzt speichern, dann erkennt die App den Pub automatisch.</small></span>
      <button class="btn primary sm" id="sg-save">Speichern</button>
      <button class="icon-btn" id="sg-no" aria-label="Später">${ICON.close}</button>
    </div>`;
    slot.querySelector('#sg-save').onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const pos = await getPosition({ maximumAge: 0 });
        await updatePub(cur, { lat: pos.lat, lng: pos.lng });
        toast(`📍 Standort für ${pub.name} gespeichert`);
        slot.innerHTML = '';
      } catch (err) { btn.disabled = false; fail(err); }
    };
    slot.querySelector('#sg-no').onclick = () => { lsSet('pub-loc-off', `${cur}:${dayKey(new Date())}`); slot.innerHTML = ''; };
    return;
  }
  if (![...state.pubs.values()].some(hasLoc)) return;
  if (lsGet('pub-suggest-off') === dayKey(new Date())) return;
  if ((await geoPermission()) !== 'granted') return;
  let pos;
  try { pos = await getPosition({ timeout: 8000, maximumAge: 60000 }); } catch { return; }
  const near = nearestPub(pos);
  if (!near || !alive() || !slot.isConnected) return;
  slot.innerHTML = `<div class="card suggest">
    <span class="attach-icon">${ICON.pin}</span>
    <span class="sg-text">Bist du im <b>${esc(near.pub.name)}</b>?<small>${fmtDist(near.d)} entfernt</small></span>
    <button class="btn primary sm" id="sg-yes">Ja</button>
    <button class="icon-btn" id="sg-no" aria-label="Nein">${ICON.close}</button>
  </div>`;
  slot.querySelector('#sg-yes').onclick = () => chooseCurrentPub(near.pub.id);
  slot.querySelector('#sg-no').onclick = () => { lsSet('pub-suggest-off', dayKey(new Date())); slot.innerHTML = ''; };
}

// Pub für den Abend wählen und den zuletzt dort bezahlten Preis übernehmen
async function chooseCurrentPub(id) {
  setCurrentPub(id);
  if (!id) { toast('Kein Pub ausgewählt'); return rerender(); }
  let msg = `📍 ${pubName(id)}`;
  try {
    const { data } = await sb.from('pints').select('price').eq('pub_id', id)
      .order('drunk_at', { ascending: false }).limit(1).abortSignal(timeoutSignal(4000));
    const last = parsePrice(data?.[0]?.price);
    if (last !== null && last !== myPrice()) { setMyPrice(last); msg += ` · Preis ${fmtEur(last)} übernommen`; }
  } catch { /* offline: Preis bleibt */ }
  toast(msg);
  rerender();
}

/* ============================================================
   Router
   ============================================================ */
const routes = { track: viewTrack, feed: viewFeed, termine: viewMeetups, stats: viewStats, me: viewMe, pub: viewPub };
let routeToken = 0;

function currentRoute() {
  const name = location.hash.replace(/^#\/?/, '').split(/[/?&]/)[0];
  return routes[name] ? name : 'track';
}
const routeArg = () => location.hash.replace(/^#\/?/, '').split(/[?&]/)[0].split('/')[1] || null;

function showChrome(on) {
  $tabbar.hidden = !on;
  document.body.classList.toggle('authed', on);
}

async function route({ quiet = false } = {}) {
  const token = ++routeToken;
  const alive = () => token === routeToken;
  state.feedHook = null;
  updateNetbar();
  if (!configured) { showChrome(false); return viewSetup(); }
  if (!state.session) { showChrome(false); return viewAuth(); }
  if (!state.me) { showChrome(false); return viewJoin(); }

  const name = currentRoute();
  showChrome(true);
  const tab = name === 'pub' ? 'stats' : name;
  $tabbar.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  if (!quiet) {
    $view.innerHTML = `<div class="loading">${pintSvg('spin')}</div>`;
    window.scrollTo(0, 0);
  }
  try {
    await routes[name](alive, routeArg());
  } catch (e) {
    if (!alive()) return;
    console.error(e);
    const net = isNetErr(e);
    $view.innerHTML = `<div class="card error-card">
      <h3>${net ? 'Gerade offline' : 'Da ist was schiefgelaufen'}</h3>
      <p class="muted">${net ? 'Diese Ansicht braucht eine Verbindung. Guinness eintragen geht unter „Zapfen“ auch offline.' : esc(errMsg(e))}</p>
      <button class="btn" id="retry">Nochmal</button></div>`;
    document.getElementById('retry').onclick = () => route();
  }
}
const rerender = () => route({ quiet: true });

/* ============================================================
   Ansicht: Einrichtung fehlt
   ============================================================ */
function viewSetup() {
  $view.innerHTML = `
    <section class="auth">
      <div class="brand">${pintSvg('big')}<h1>Sláinte</h1><p class="muted">Fast fertig</p></div>
      <div class="card stack">
        <p>Die App ist noch nicht mit Supabase verbunden.</p>
        <p class="muted small">Trage in <code>config.js</code> deine <b>SUPABASE_URL</b> und den <b>anon/publishable Key</b> ein. Die Schritte stehen in der README.</p>
      </div>
    </section>`;
}

/* ============================================================
   Ansicht: Login / Registrierung
   ============================================================ */
function viewAuth() {
  $view.innerHTML = `
    <section class="auth">
      <div class="brand">${pintSvg('big')}<h1>Sláinte</h1><p class="muted">Guinness-Tracker · ${esc(GROUP)}</p></div>
      <form id="auth-form" class="card stack" novalidate>
        <label>E-Mail <input type="email" name="email" autocomplete="email" inputmode="email" required></label>
        <label>Passwort <input type="password" name="password" autocomplete="current-password" minlength="6" required></label>
        <p class="form-msg" id="auth-msg" hidden></p>
        <button class="btn primary" value="login">Anmelden</button>
        <button class="btn ghost" value="signup">Neues Konto erstellen</button>
        <button type="button" class="link" id="forgot">Passwort vergessen?</button>
      </form>
    </section>`;

  const form = document.getElementById('auth-form');
  const msg = document.getElementById('auth-msg');
  const say = (t, kind = '') => { msg.hidden = false; msg.className = `form-msg ${kind}`; msg.textContent = t; };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const mode = e.submitter?.value || 'login';
    const email = form.email.value.trim();
    const password = form.password.value;
    if (!email || password.length < 6) return say('E-Mail und Passwort (mind. 6 Zeichen) eingeben.', 'error');
    const buttons = form.querySelectorAll('button');
    buttons.forEach((b) => (b.disabled = true));
    try {
      if (mode === 'signup') {
        const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
        if (error) throw error;
        if (!data.session) say('Fast geschafft: Bitte den Link in der Bestätigungs-Mail antippen, dann hier anmelden.', 'ok');
      } else {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
    } catch (err) {
      say(errMsg(err), 'error');
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  });

  document.getElementById('forgot').onclick = async () => {
    const email = form.email.value.trim();
    if (!email) return say('Gib oben zuerst deine E-Mail ein.', 'error');
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) return say(errMsg(error), 'error');
    say('Wenn es ein Konto gibt, ist ein Link zum Zurücksetzen unterwegs.', 'ok');
  };
}

function openPasswordReset() {
  const m = openModal(`
    <h2>Neues Passwort</h2>
    <form class="stack" id="pw-form">
      <label>Neues Passwort <input type="password" name="pw" minlength="6" autocomplete="new-password" required></label>
      <button class="btn primary">Speichern</button>
    </form>`);
  m.el.querySelector('#pw-form').onsubmit = async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.updateUser({ password: e.target.pw.value });
    if (error) return fail(error);
    m.close();
    toast('Passwort geändert');
  };
}

/* ============================================================
   Ansicht: Gruppe beitreten
   ============================================================ */
function colorPicker(selected) {
  return `<div class="swatches">${COLORS.map((c) => `
    <label class="swatch" style="--c:${c}"><input type="radio" name="color" value="${c}" ${c === selected ? 'checked' : ''}><span></span></label>`).join('')}</div>`;
}

function viewJoin() {
  const suggestion = (state.session.user.email || '').split('@')[0].slice(0, 24);
  $view.innerHTML = `
    <section class="auth">
      <div class="brand">${pintSvg('big')}<h1>Willkommen</h1><p class="muted">Tritt der ${esc(GROUP)} bei</p></div>
      <form id="join-form" class="card stack">
        <label>Dein Name in der Runde <input name="username" maxlength="24" minlength="2" required value="${esc(suggestion)}"></label>
        <label>Gruppen-Code <input name="code" autocomplete="off" autocapitalize="characters" required placeholder="vom Gruppen-Admin"></label>
        <div><span class="field-label">Deine Farbe</span>${colorPicker(COLORS[Math.floor(Math.random() * COLORS.length)])}</div>
        <p class="form-msg error" id="join-msg" hidden></p>
        <button class="btn primary">Beitreten</button>
        <button type="button" class="link" id="logout">Abmelden</button>
      </form>
    </section>`;

  const form = document.getElementById('join-form');
  const msg = document.getElementById('join-msg');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('.btn.primary');
    btn.disabled = true;
    msg.hidden = true;
    try {
      const { data, error } = await sb.rpc('join_group', {
        p_code: form.code.value.trim(),
        p_username: form.username.value.trim(),
        p_color: form.color.value,
      });
      if (error) throw error;
      state.me = data;
      lsSet('cache:me', data);
      await loadProfiles();
      startLive();
      location.hash = '#/track';
      route();
      toast(`Willkommen, ${data.username}! 🍺`);
    } catch (err) {
      msg.hidden = false;
      msg.textContent = errMsg(err);
      btn.disabled = false;
    }
  };
  document.getElementById('logout').onclick = () => sb.auth.signOut();
}

/* ============================================================
   Ansicht: Zapfen (Tracken)
   ============================================================ */
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function installCard() {
  if (isStandalone() || lsGet('install-dismissed')) return '';
  let body;
  if (state.installPrompt) {
    body = `<p class="muted small">Leg dir Sláinte als App auf den Startbildschirm.</p><button class="btn primary sm" id="install-btn">Installieren</button>`;
  } else if (isIOS()) {
    body = `<p class="muted small">In Safari unten auf <span class="kbd">${ICON.share} Teilen</span> tippen, dann <b>„Zum Home-Bildschirm“</b>.</p>`;
  } else {
    body = `<p class="muted small">Im Browser-Menü <b>⋮</b> → <b>„Zum Startbildschirm hinzufügen“</b> bzw. <b>„App installieren“</b>.</p>`;
  }
  return `<section class="card install" id="install">
    <button class="icon-btn close" id="install-x" aria-label="Ausblenden">${ICON.close}</button>
    <h3>Als App aufs Handy</h3>${body}</section>`;
}

// Für welches Jahr gibt es gerade einen Rückblick? (Mitte Dezember bis Ende Jänner)
function wrappedYear(now = new Date()) {
  if (now.getMonth() === 11 && now.getDate() >= 15) return now.getFullYear();
  if (now.getMonth() === 0) return now.getFullYear() - 1;
  return null;
}

async function loadTrackData(now) {
  const me = state.me;
  const year = now.getFullYear();
  const [yr, wk, tonight, recent] = await Promise.all([
    fetchAll(() => sb.from('pints').select('price').eq('user_id', me.id).gte('drunk_at', new Date(year, 0, 1).toISOString()).order('id')),
    sb.from('pints').select('id', { count: 'exact', head: true }).eq('user_id', me.id).gte('drunk_at', weekStart(now).toISOString()),
    sb.from('pints').select('user_id, price, pub_id, drunk_at').gte('drunk_at', nightStart(now).toISOString()),
    sb.from('pints').select('id, client_id, drunk_at, created_at, photo_path, caption, price, pub_id').eq('user_id', me.id)
      .order('drunk_at', { ascending: false }).order('id', { ascending: false }).limit(6),
  ]);
  for (const r of [wk, tonight, recent]) if (r.error) throw r.error;
  const data = {
    year, night: nightStart(now).toISOString(), week: weekStart(now).toISOString(),
    yearCount: yr.length, yearSpent: sumPrice(yr), weekCount: wk.count ?? 0,
    tonight: tonight.data, recent: recent.data,
  };
  lsSet('cache:track', data);
  return data;
}

async function viewTrack(alive) {
  const me = state.me;
  const now = new Date();
  const year = now.getFullYear();
  let d, offline = false;
  try {
    if (state.offlineOnly) throw new Error('offline');
    d = await loadTrackData(now);
    await ensureKnown(d.tonight);
  } catch (e) {
    if (!isNetErr(e) && !state.offlineOnly) throw e;
    // Offline: letzten Stand nehmen, soweit er noch zum Abend/zur Woche/zum Jahr passt
    offline = true;
    const c = lsGet('cache:track') || {};
    const night = nightStart(now).toISOString(), week = weekStart(now).toISOString();
    d = {
      year,
      yearCount: c.year === year ? c.yearCount || 0 : 0,
      yearSpent: c.year === year ? c.yearSpent || 0 : 0,
      weekCount: c.week === week ? c.weekCount || 0 : 0,
      tonight: c.night === night ? c.tonight || [] : [],
      recent: c.recent || [],
    };
  }
  if (!alive()) return;

  // noch nicht gesendete Guinness mit einrechnen
  const syncedIds = new Set(d.recent.map((r) => r.client_id).filter(Boolean));
  const pending = myQueue().filter((q) => !syncedIds.has(q.client_id)).map((q) => ({ ...q, pending: true }));
  const nStart = nightStart(now), wStart = weekStart(now), yStart = new Date(year, 0, 1);
  const tonight = [...d.tonight, ...pending.filter((q) => new Date(q.drunk_at) >= nStart)];
  const weekCount = d.weekCount + pending.filter((q) => new Date(q.drunk_at) >= wStart).length;
  const pendYear = pending.filter((q) => new Date(q.drunk_at) >= yStart);
  const yearCount = d.yearCount + pendYear.length;
  const yearSpent = d.yearSpent + sumPrice(pendYear);
  const recent = [...pending, ...d.recent].sort((a, b) => new Date(b.drunk_at) - new Date(a.drunk_at)).slice(0, 6);

  const round = new Map();
  const lastPub = new Map();
  for (const r of [...tonight].sort((a, b) => new Date(a.drunk_at) - new Date(b.drunk_at))) {
    round.set(r.user_id, (round.get(r.user_id) || 0) + 1);
    if (r.pub_id) lastPub.set(r.user_id, r.pub_id);
  }
  const mine = round.get(me.id) || 0;
  const mineSpent = sumPrice(tonight.filter((r) => r.user_id === me.id));
  const price = myPrice();
  const pubId = currentPub();
  const roundList = [...round.entries()].sort((a, b) => b[1] - a[1]);
  const last = recent.find((r) => !r.pending);
  const canAttach = !offline && last && last === recent[0] && !last.photo_path && Date.now() - new Date(last.created_at).getTime() < ATTACH_WINDOW_MIN * 60e3;
  const hour = now.getHours();
  const greet = hour < 5 ? 'Noch wach' : hour < 11 ? 'Guten Morgen' : hour < 17 ? 'Servus' : 'Guten Abend';
  const wy = wrappedYear(now);

  $view.innerHTML = `
    <section class="track">
      <p class="eyebrow">${esc(GROUP)}</p>
      <h1 class="hello">${greet}, ${esc(me.username)}</h1>

      <div class="tally">
        <div><b>${mine}</b><span>Heute</span></div>
        <div><b>${weekCount}</b><span>Woche</span></div>
        <div><b>${yearCount}</b><span>${year}</span></div>
      </div>
      <p class="spent"><span>Heute <b>${fmtEur(mineSpent)}</b></span><span>${year} <b>${fmtEurShort(yearSpent)}</b></span></p>

      <button class="pour" id="pour" aria-label="Ein Guinness eintragen">
        ${pintSvg()}
        <span class="pour-label">+1 Guinness</span>
      </button>
      <div class="chips">
        <button class="chip ${pubId ? 'on' : ''}" id="pub">${ICON.pin}<span>${pubId ? esc(pubName(pubId)) : 'Pub wählen'}</span></button>
        <button class="chip" id="price"><span>${fmtEur(price)}</span><i aria-hidden="true">✎</i></button>
      </div>
      <div id="pub-suggest"></div>
      <p class="hint">${offline ? 'Offline – Guinness werden gemerkt und später gesendet.' : `Ein Abend zählt bis ${ROLLOVER_H} Uhr früh.`}</p>

      ${canAttach ? `
        <button class="card attach" id="attach">
          <span class="attach-icon">${ICON.camera}</span>
          <span><b>Foto zum letzten Guinness</b><small>zählt nicht doppelt</small></span>
        </button>` : ''}

      ${meetupTeaser()}

      ${wy && !offline ? `
        <button class="card wrapped-teaser" id="wrapped">
          <span class="attach-icon">${ICON.spark}</span>
          <span><b>Dein Jahresrückblick ${wy}</b><small>Dein Guinness-Jahr in Zahlen</small></span>
        </button>` : ''}

      ${installCard()}
      ${pushPromptCard()}

      <section class="card">
        <h3>Heute in der Runde <span class="muted">${tonight.length || ''}</span></h3>
        ${roundList.length ? `<ul class="people">${roundList.map(([uid, c]) => {
          const p = prof(uid);
          const where = lastPub.get(uid);
          return `<li class="${uid === me.id ? 'me' : ''}">${avatar(p)}
            <span class="name">${esc(p.username)}${where ? `<a class="pub-ref" href="#/pub/${where}">${ICON.pin}${esc(pubName(where))}</a>` : ''}</span>
            <span class="minis">${pintSvg().repeat(Math.min(c, 8))}${c > 8 ? '<em>+</em>' : ''}</span><b>${c}</b></li>`;
        }).join('')}</ul>` : '<p class="muted">Noch keiner. Mach den Anfang.</p>'}
      </section>

      <section class="card">
        <h3>Deine letzten</h3>
        ${recent.length ? `<ul class="list">${recent.map((p, i) => `
          <li><span class="li-main"><span>${fmtDateTime(p.drunk_at)}</span>${p.pub_id ? `<small class="muted">${esc(pubName(p.pub_id))}</small>` : ''}</span>
            ${p.pending ? '<span class="tag wait">wartet</span>' : p.photo_path ? '<span class="tag">Foto</span>' : ''}
            <span class="price">${fmtEur(p.price)}</span>
            <button class="icon-btn" data-del="${i}" aria-label="Löschen">${ICON.trash}</button></li>`).join('')}</ul>`
          : '<p class="muted">Noch nichts eingetragen.</p>'}
        <details class="backfill">
          <summary>Guinness nachtragen</summary>
          <form id="backfill" class="row">
            <input type="datetime-local" name="when" required max="${toLocalInput(now)}" value="${toLocalInput(new Date(now.getTime() - 3600e3))}">
            <button class="btn sm">Eintragen</button>
          </form>
        </details>
      </section>
    </section>`;

  const pour = document.getElementById('pour');
  pour.onclick = async () => {
    pour.disabled = true;
    navigator.vibrate?.(30);
    pour.classList.remove('pop'); void pour.offsetWidth; pour.classList.add('pop');
    try {
      const { pint, queued } = await trackPint({ price, pub_id: pubId });
      toast(queued ? `Offline gemerkt · Nr. ${mine + 1} heute 🍺` : `Sláinte! Nr. ${mine + 1} heute · ${fmtEur(price)} 🍺`, {
        action: { label: 'Rückgängig', fn: async () => { try { await deletePint(pint); toast('Rückgängig gemacht'); rerender(); } catch (e) { fail(e); } } },
      });
      await rerender();
    } catch (e) {
      fail(e);
      pour.disabled = false;
    }
  };

  document.getElementById('attach')?.addEventListener('click', () => pickPhoto((f) => openComposer(f, { pint: last })));
  document.getElementById('wrapped')?.addEventListener('click', () => openWrapped(wy));

  document.getElementById('install-x')?.addEventListener('click', () => { lsSet('install-dismissed', true); document.getElementById('install').remove(); });
  document.getElementById('push-x')?.addEventListener('click', () => { lsSet('push-prompt-off', true); document.getElementById('push-prompt').remove(); });
  document.getElementById('push-on')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try { await enablePush(); toast('Benachrichtigungen aktiv 🔔'); document.getElementById('push-prompt')?.remove(); }
    catch (err) { btn.disabled = false; fail(err); }
  });
  document.getElementById('install-btn')?.addEventListener('click', async () => {
    const prompt = state.installPrompt;
    if (!prompt) return;
    state.installPrompt = null;
    prompt.prompt();
    await prompt.userChoice.catch(() => null);
    document.getElementById('install')?.remove();
  });

  $view.querySelectorAll('[data-del]').forEach((btn) => {
    btn.onclick = async () => {
      const p = recent[Number(btn.dataset.del)];
      if (!p || !confirm(`Guinness vom ${fmtDateTime(p.drunk_at)} löschen?${p.photo_path ? ' Das Foto wird mitgelöscht.' : ''}`)) return;
      try { await deletePint(p); toast('Gelöscht'); rerender(); } catch (e) { fail(e); }
    };
  });

  document.getElementById('backfill').onsubmit = async (e) => {
    e.preventDefault();
    const when = new Date(e.target.when.value);
    if (isNaN(when) || when > new Date()) return toast('Zeitpunkt prüfen', { kind: 'error' });
    try {
      const { queued } = await trackPint({ drunk_at: when.toISOString(), price });
      toast(`${queued ? 'Offline gemerkt' : 'Nachgetragen'}: ${fmtDateTime(when)} · ${fmtEur(price)}`);
      rerender();
    } catch (err) { fail(err); }
  };

  document.getElementById('price').onclick = () => openPriceEditor({
    title: 'Preis pro Guinness',
    note: 'Gilt ab jetzt für deine neuen Guinness (auf diesem Gerät). Einzelne Einträge änderst du unter „Ich“.',
    value: price,
    onSave: (v) => { setMyPrice(v); toast(`Neuer Preis: ${fmtEur(v)}`); rerender(); },
  });

  document.getElementById('pub').onclick = () => openPubPicker({
    title: 'Wo bist du heute?',
    selectedId: pubId,
    onSelect: (id) => chooseCurrentPub(id),
  });

  if (!offline) suggestPub(alive);
}

/* ============================================================
   Ansicht: Feed
   ============================================================ */
function postHtml(p) {
  const u = prof(p.user_id);
  const mine = p.user_id === state.me.id;
  return `
    <article class="post" data-id="${p.id}">
      <header>
        ${avatar(u)}
        <div class="who"><b>${esc(u.username)}</b><span class="meta"><time datetime="${esc(p.drunk_at)}" title="${esc(fmtDateTime(p.drunk_at))}">${esc(ago(p.drunk_at))}</time>${p.pub_id ? ` · <a class="pub-ref" href="#/pub/${p.pub_id}">${ICON.pin}${esc(pubName(p.pub_id))}</a>` : ''}</span></div>
        ${mine ? `<button class="icon-btn" data-act="del" aria-label="Beitrag löschen">${ICON.trash}</button>` : ''}
      </header>
      <div class="photo" data-act="photo">
        <img src="${esc(photoUrl(p.photo_path))}" loading="lazy" decoding="async" alt="Guinness von ${esc(u.username)}">
        <span class="burst">🍻</span>
        <span class="burst dv-burst">💩</span>
        ${downvoteStamp(p)}
      </div>
      <footer>
        ${gRow(p)}
        <div class="post-actions">${cheerBtn(p)}${commentBtn(p)}${downvoteBtn(p)}</div>
        ${p.caption ? `<p class="caption"><b>${esc(u.username)}</b> ${esc(p.caption)}</p>` : ''}
        ${commentPreview(p)}
      </footer>
    </article>`;
}

function commentBtn(p) {
  return `<button class="cheer comment-btn" data-act="comments">💬 <span>Kommentieren</span>${p.comments.length ? `<b>${p.comments.length}</b>` : ''}</button>`;
}

function commentLine(c, { full = false, canDelete = false } = {}) {
  const u = prof(c.user_id);
  return `<li class="cmt" data-cid="${c.id}">
    ${full ? avatar(u, 'sm') : ''}
    <div class="cmt-body"><p><b>${esc(u.username)}</b> ${esc(c.body)}</p>${full ? `<small class="muted">${esc(ago(c.created_at))}</small>` : ''}</div>
    ${canDelete ? `<button class="icon-btn cmt-del" data-del-cmt="${c.id}" aria-label="Kommentar löschen">${ICON.close}</button>` : ''}
  </li>`;
}

function commentPreview(p) {
  const n = p.comments.length;
  if (!n) return '<div class="cmt-preview"></div>';
  const last = p.comments.slice(-2);
  return `<div class="cmt-preview">
    ${n > 2 ? `<button class="link cmt-all" data-act="comments">Alle ${n} Kommentare anzeigen</button>` : ''}
    <ul class="cmt-list" data-act="comments">${last.map((c) => commentLine(c)).join('')}</ul>
  </div>`;
}

// Kommentare als Sheet: Liste + Eingabe, live aktualisiert
function openComments(p, onChange) {
  const owner = p.user_id === state.me.id;
  const m = openModal(`
    <div class="cmt-sheet">
      <div class="cmt-head"><img src="${esc(photoUrl(p.photo_path))}" alt=""><div><b>${esc(prof(p.user_id).username)}</b><small class="muted">${esc(ago(p.drunk_at))}${p.caption ? ` · ${esc(p.caption)}` : ''}</small></div>
        <button class="icon-btn" data-close aria-label="Schließen">${ICON.close}</button></div>
      <ul class="cmt-full" id="cmt-full"></ul>
      <form class="cmt-form" id="cmt-form">
        ${avatar(state.me, 'sm')}
        <input name="body" maxlength="500" placeholder="Kommentar schreiben …" autocomplete="off" enterkeyhint="send">
        <button class="btn primary sm" id="cmt-send">Senden</button>
      </form>
    </div>`, { cls: 'cmt-modal', onClose: () => { state.commentHook = null; } });

  const $list = m.el.querySelector('#cmt-full');
  const form = m.el.querySelector('#cmt-form');
  const paint = () => {
    $list.innerHTML = p.comments.length
      ? p.comments.map((c) => commentLine(c, { full: true, canDelete: c.user_id === state.me.id || owner })).join('')
      : '<li class="muted small cmt-empty">Noch keine Kommentare. Schreib den ersten!</li>';
    $list.scrollTop = $list.scrollHeight;
    onChange();
  };
  paint();
  setTimeout(() => form.body.focus(), 300);

  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = form.body.value.trim();
    if (!body) return;
    const btn = m.el.querySelector('#cmt-send');
    btn.disabled = true;
    state.lastLocalWrite = Date.now();
    const { data, error } = await sb.from('photo_comments').insert({ pint_id: p.id, user_id: state.me.id, body }).select().single();
    btn.disabled = false;
    if (error) return fail(error);
    form.body.value = '';
    if (!p.comments.some((c) => c.id === data.id)) p.comments.push(data);
    paint();
  };

  $list.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del-cmt]');
    if (!b || !confirm('Kommentar löschen?')) return;
    const id = Number(b.dataset.delCmt);
    const { error } = await sb.from('photo_comments').delete().eq('id', id);
    if (error) return fail(error);
    p.comments = p.comments.filter((c) => c.id !== id);
    paint();
  });

  // Live: neue/gelöschte Kommentare anderer
  // (der Feed-Hook hat den Kommentar evtl. schon in p.comments eingetragen – hier nur sicherstellen & neu zeichnen)
  state.commentHook = ({ eventType, new: n, old: o }) => {
    if (eventType === 'INSERT' && n?.pint_id === p.id) {
      if (!p.comments.some((x) => x.id === n.id)) p.comments.push(n);
      ensureKnown([n]).then(paint);
    }
    if (eventType === 'DELETE' && o?.id) { p.comments = p.comments.filter((x) => x.id !== o.id); paint(); }
  };
}

// Super-Downvote: einer pro Person und Tag
const todayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const downvoteLeft = () => !state.myLastDownvote || new Date(state.myLastDownvote.created_at) < todayStart();
function downvoteBtn(p) {
  const own = p.user_id === state.me.id;
  const mine = p.downvotes.some((d) => d.user_id === state.me.id);
  const n = p.downvotes.length;
  if (own && !n) return '';
  const names = p.downvotes.map((d) => prof(d.user_id).username).join(', ');
  return `<button class="cheer dv-btn ${mine ? 'on' : ''} ${!own && !mine && !downvoteLeft() ? 'used' : ''}" data-act="downvote" title="${esc(names || 'Super-Downvote – einer pro Tag')}" aria-label="Super-Downvote">💩${n ? `<b>${n}</b>` : ''}</button>`;
}
function downvoteStamp(p) {
  if (!p.downvotes.length) return '';
  const names = p.downvotes.map((d) => esc(prof(d.user_id).username)).join(', ');
  return `<span class="dv-stamp" title="Super-Downvote von ${names}"><b>💩 Super-Downvote</b><small>von ${names}</small></span>`;
}

function cheerBtn(p) {
  const on = p.cheers.includes(state.me.id);
  const names = p.cheers.map((id) => prof(id).username).join(', ');
  return `<button class="cheer ${on ? 'on' : ''}" data-act="cheer" title="${esc(names)}" aria-pressed="${on}">🍻 <span>Sláinte</span>${p.cheers.length ? `<b>${p.cheers.length}</b>` : ''}</button>`;
}

async function viewFeed(alive) {
  $view.innerHTML = `
    <section class="feed">
      <h1 class="page-title">Feed</h1>
      <button class="card upload" id="upload">
        <span class="attach-icon">${ICON.camera}</span>
        <span><b>Foto posten</b><small>zählt automatisch als +1 Guinness</small></span>
      </button>
      <button class="new-posts" id="new-posts" hidden>Neue Fotos – antippen</button>
      <div id="posts"></div>
      <button class="btn ghost" id="more" hidden>Mehr laden</button>
    </section>`;

  const $posts = document.getElementById('posts');
  const $more = document.getElementById('more');
  const $newPosts = document.getElementById('new-posts');
  const byId = new Map();
  let offset = 0;

  async function load() {
    $more.disabled = true;
    const { data, error } = await sb.from('pints').select('id, user_id, drunk_at, photo_path, caption, pub_id')
      .not('photo_path', 'is', null)
      .order('drunk_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + FEED_PAGE - 1);
    if (error) throw error;
    let cheers = [];
    let ratings = [];
    let comments = [];
    let downvotes = [];
    if (!offset) {
      const { data: last } = await sb.from('super_downvotes').select('pint_id, created_at').eq('user_id', state.me.id)
        .order('created_at', { ascending: false }).limit(1);
      state.myLastDownvote = last?.[0] || null;
    }
    if (data.length) {
      const ids = data.map((p) => p.id);
      const [r, rt, cm, dv] = await Promise.all([
        sb.from('cheers').select('pint_id, user_id').in('pint_id', ids),
        fetchRatings(ids),
        sb.from('photo_comments').select('id, pint_id, user_id, body, created_at').in('pint_id', ids).order('created_at'),
        sb.from('super_downvotes').select('pint_id, user_id, created_at').in('pint_id', ids),
      ]);
      if (r.error) throw r.error;
      if (cm.error) throw cm.error;
      if (dv.error) throw dv.error;
      downvotes = dv.data;
      cheers = r.data;
      ratings = rt;
      comments = cm.data;
    }
    await ensureKnown([...data, ...cheers, ...comments]);
    if (!alive()) return;
    if (!offset && !data.length) {
      $posts.innerHTML = `<div class="empty">${pintSvg('big')}<p>Noch keine Fotos.<br>Das erste Guinness-Foto gehört dir.</p></div>`;
    }
    for (const p of data) {
      p.cheers = cheers.filter((c) => c.pint_id === p.id).map((c) => c.user_id);
      p.ratings = ratings.filter((r) => r.pint_id === p.id).map(({ user_id, score }) => ({ user_id, score }));
      p.comments = comments.filter((c) => c.pint_id === p.id);
      p.downvotes = downvotes.filter((d) => d.pint_id === p.id);
      byId.set(p.id, p);
      $posts.insertAdjacentHTML('beforeend', postHtml(p));
    }
    offset += data.length;
    $more.hidden = data.length < FEED_PAGE;
    $more.disabled = false;
  }

  await load();
  if (!alive()) return;
  $more.onclick = () => load().catch(fail);
  document.getElementById('upload').onclick = () => pickPhoto((f) => openComposer(f));
  $newPosts.onclick = () => route();

  const paintG = (p) => {
    const art = $posts.querySelector(`.post[data-id="${p.id}"]`);
    if (art) art.querySelector('.gsplit').outerHTML = gRow(p);
  };

  async function rate(p, v) {
    if (p.user_id === state.me.id) return toast('Dein eigenes Foto bewerten die anderen 😉');
    const before = p.ratings;
    const mine = before.find((r) => r.user_id === state.me.id)?.score || 0;
    const score = mine === v ? 0 : v;
    p.ratings = before.filter((r) => r.user_id !== state.me.id);
    if (score) p.ratings.push({ user_id: state.me.id, score });
    paintG(p);
    if (score) { navigator.vibrate?.(12); toast(`Split the G: ${G_LABELS[score]}`); }
    try { await saveRating(p.id, score); } catch (e) { p.ratings = before; paintG(p); fail(e); }
  }

  const paintComments = (p) => {
    const art = $posts.querySelector(`.post[data-id="${p.id}"]`);
    if (!art) return;
    art.querySelector('.comment-btn').outerHTML = commentBtn(p);
    art.querySelector('.cmt-preview').outerHTML = commentPreview(p);
  };

  const paintDownvotes = (p) => {
    const art = $posts.querySelector(`.post[data-id="${p.id}"]`);
    if (!art) return;
    const btn = art.querySelector('.dv-btn');
    const html = downvoteBtn(p);
    if (btn) btn.outerHTML = html || '';
    else if (html) art.querySelector('.post-actions').insertAdjacentHTML('beforeend', html);
    art.querySelector('.dv-stamp')?.remove();
    art.querySelector('.photo').insertAdjacentHTML('beforeend', downvoteStamp(p));
  };
  // Nach Vergabe ändert sich, ob man heute noch kann -> alle Buttons auffrischen
  const paintAllDownvotes = () => { for (const p of byId.values()) paintDownvotes(p); };

  async function superDownvote(p, art) {
    if (p.user_id === state.me.id) return toast('Für eigene Fotos gibt’s keinen Super-Downvote 😉');
    const mine = p.downvotes.find((d) => d.user_id === state.me.id);
    if (mine) {
      if (!confirm('Super-Downvote zurücknehmen?')) return;
      state.lastLocalWrite = Date.now();
      const { error } = await sb.from('super_downvotes').delete().eq('pint_id', p.id).eq('user_id', state.me.id);
      if (error) return fail(error);
      p.downvotes = p.downvotes.filter((d) => d.user_id !== state.me.id);
      if (state.myLastDownvote?.pint_id === p.id) state.myLastDownvote = null;
      paintAllDownvotes();
      return toast(new Date(mine.created_at) >= todayStart() ? 'Zurückgenommen – du hast heute wieder einen 💩' : 'Zurückgenommen');
    }
    if (!downvoteLeft()) return toast('Dein Super-Downvote für heute ist schon weg – morgen gibt’s einen neuen 💩', { kind: 'error' });
    if (!confirm(`💩 Super-Downvote für das Foto von ${prof(p.user_id).username}?\nDu hast nur einen pro Tag.`)) return;
    state.lastLocalWrite = Date.now();
    const { data, error } = await sb.from('super_downvotes').insert({ pint_id: p.id, user_id: state.me.id }).select().single();
    if (error) return fail(/row-level/i.test(error.message) ? new Error('Heute schon vergeben – morgen gibt’s einen neuen 💩') : error);
    p.downvotes.push(data);
    state.myLastDownvote = data;
    paintAllDownvotes();
    const burst = art.querySelector('.dv-burst');
    burst.classList.remove('go'); void burst.offsetWidth; burst.classList.add('go');
    art.classList.remove('shake'); void art.offsetWidth; art.classList.add('shake');
    navigator.vibrate?.([60, 40, 120]);
    toast('💩 Super-Downvote verteilt!');
  }

  const paintCheers = (p) => {
    const art = $posts.querySelector(`.post[data-id="${p.id}"]`);
    if (art) art.querySelector('.cheer').outerHTML = cheerBtn(p);
  };

  // Live: neue Fotos ankündigen, Sláinte-Zähler aktualisieren
  state.feedHook = (kind, payload) => {
    if (kind === 'pint') {
      const { eventType, rec } = payload;
      if ((eventType === 'INSERT' || eventType === 'UPDATE') && rec.photo_path && !byId.has(rec.id) && rec.user_id !== state.me.id) $newPosts.hidden = false;
      if (eventType === 'DELETE' && byId.has(rec.id)) { $posts.querySelector(`.post[data-id="${rec.id}"]`)?.remove(); byId.delete(rec.id); }
      return;
    }
    if (kind === 'downvote') {
      const { eventType, new: n, old: o } = payload;
      const d = n && n.pint_id ? n : o;
      const p = d && byId.get(d.pint_id);
      if (!p || d.user_id === state.me.id) return;
      p.downvotes = p.downvotes.filter((x) => x.user_id !== d.user_id);
      if (eventType === 'INSERT') {
        p.downvotes.push(n);
        if (p.user_id === state.me.id) toast(`💩 ${prof(n.user_id).username} hat deinem Foto einen Super-Downvote verpasst!`);
      }
      return paintDownvotes(p);
    }
    if (kind === 'comment') {
      const { eventType, new: n, old: o } = payload;
      if (eventType === 'INSERT') {
        const p = byId.get(n.pint_id);
        if (!p || p.comments.some((c) => c.id === n.id)) return;
        p.comments.push(n);
        ensureKnown([n]).then(() => paintComments(p));
      } else if (eventType === 'DELETE') {
        for (const p of byId.values()) {
          if (p.comments.some((c) => c.id === o.id)) { p.comments = p.comments.filter((c) => c.id !== o.id); paintComments(p); }
        }
      }
      return;
    }
    if (kind === 'rating') {
      const { eventType, new: n, old: o } = payload;
      const r = n && n.pint_id ? n : o;
      const p = r && byId.get(r.pint_id);
      if (!p || r.user_id === state.me.id) return;
      p.ratings = p.ratings.filter((x) => x.user_id !== r.user_id);
      if (eventType !== 'DELETE') p.ratings.push({ user_id: r.user_id, score: r.score });
      return paintG(p);
    }
    const { eventType, new: n, old: o } = payload;
    const c = n && n.pint_id ? n : o;
    const p = c && byId.get(c.pint_id);
    if (!p || c.user_id === state.me.id) return;
    if (eventType === 'INSERT' && !p.cheers.includes(c.user_id)) p.cheers.push(c.user_id);
    if (eventType === 'DELETE') p.cheers = p.cheers.filter((id) => id !== c.user_id);
    paintCheers(p);
  };

  async function toggleCheer(p, el, force) {
    const on = p.cheers.includes(state.me.id);
    if (force && on) return;
    // optimistisch aktualisieren
    p.cheers = on ? p.cheers.filter((id) => id !== state.me.id) : [...p.cheers, state.me.id];
    el.querySelector('.cheer').outerHTML = cheerBtn(p);
    if (!on) navigator.vibrate?.(15);
    const { error } = on
      ? await sb.from('cheers').delete().eq('pint_id', p.id).eq('user_id', state.me.id)
      : await sb.from('cheers').insert({ pint_id: p.id, user_id: state.me.id });
    if (error) {
      p.cheers = on ? [...p.cheers, state.me.id] : p.cheers.filter((id) => id !== state.me.id);
      el.querySelector('.cheer').outerHTML = cheerBtn(p);
      fail(error);
    }
  }

  let lastTap = { id: null, t: 0 };
  $posts.addEventListener('click', async (e) => {
    const actEl = e.target.closest('[data-act]');
    const art = e.target.closest('.post');
    if (!actEl || !art) return;
    const p = byId.get(Number(art.dataset.id));
    if (!p) return;
    const act = actEl.dataset.act;

    if (act === 'cheer') return toggleCheer(p, art);
    if (act === 'comments') return openComments(p, () => paintComments(p));
    if (act === 'downvote') return superDownvote(p, art);
    if (act === 'rate') return rate(p, Number(actEl.dataset.v));

    if (act === 'photo') { // Doppeltipp = Sláinte
      const t = Date.now();
      if (lastTap.id === p.id && t - lastTap.t < 320) {
        const burst = art.querySelector('.burst');
        burst.classList.remove('go'); void burst.offsetWidth; burst.classList.add('go');
        toggleCheer(p, art, true);
        lastTap = { id: null, t: 0 };
      } else lastTap = { id: p.id, t };
      return;
    }

    if (act === 'del') {
      if (!confirm('Beitrag löschen? Das zugehörige Guinness wird ebenfalls entfernt.')) return;
      try {
        await deletePint(p);
        art.remove();
        byId.delete(p.id);
        offset = Math.max(0, offset - 1);
        toast('Gelöscht');
      } catch (err) { fail(err); }
    }
  });
}

/* ============================================================
   Statistik (auch Basis für den Jahresrückblick)
   ============================================================ */
function computeStats(rows) {
  const users = new Map();
  const pubs = new Map();
  const months = Array(12).fill(0);
  const monthsMe = Array(12).fill(0);
  const weekdays = Array(7).fill(0);
  const nights = new Set();
  let first = null;
  let photos = 0;
  let spent = 0;
  let priciest = null;
  let untagged = 0;

  for (const r of rows) {
    const d = new Date(r.drunk_at);
    let u = users.get(r.user_id);
    if (!u) users.set(r.user_id, (u = { id: r.user_id, count: 0, photos: 0, spent: 0, days: new Map(), months: Array(12).fill(0), weekdays: Array(7).fill(0), pubs: new Map(), rows: [] }));
    u.count++;
    u.rows.push(r);
    const pr = Number(r.price) || 0;
    u.spent += pr;
    spent += pr;
    if (!priciest || pr > Number(priciest.price)) priciest = r;
    if (r.photo_path) { u.photos++; photos++; }
    const k = dayKey(d);
    u.days.set(k, (u.days.get(k) || 0) + 1);
    nights.add(k);
    months[d.getMonth()]++;
    u.months[d.getMonth()]++;
    if (r.user_id === state.me.id) monthsMe[d.getMonth()]++;
    const wd = (shifted(d).getDay() + 6) % 7;
    weekdays[wd]++;
    u.weekdays[wd]++;
    if (r.pub_id) {
      let p = pubs.get(r.pub_id);
      if (!p) pubs.set(r.pub_id, (p = { id: r.pub_id, count: 0, spent: 0, users: new Map() }));
      p.count++;
      p.spent += pr;
      p.users.set(r.user_id, (p.users.get(r.user_id) || 0) + 1);
      u.pubs.set(r.pub_id, (u.pubs.get(r.pub_id) || 0) + 1);
    } else untagged++;
    if (!first || d < new Date(first.drunk_at)) first = r;
  }

  const ids = new Set([...state.profiles.keys(), ...users.keys()]);
  const ranking = [...ids].map((id) => users.get(id) || { id, count: 0, photos: 0, spent: 0, days: new Map(), pubs: new Map(), rows: [] })
    .sort((a, b) => b.count - a.count || prof(a.id).username.localeCompare(prof(b.id).username, 'de'));

  let record = null;
  for (const u of users.values()) {
    for (const [day, count] of u.days) {
      if (!record || count > record.count || (count === record.count && day < record.day)) record = { id: u.id, day, count };
    }
  }
  const active = [...users.values()];
  const photoKing = active.filter((u) => u.photos).sort((a, b) => b.photos - a.photos)[0];
  const bigSpender = [...active].sort((a, b) => b.spent - a.spent)[0];
  const regular = [...active].sort((a, b) => b.days.size - a.days.size)[0];
  const pubList = [...pubs.values()].sort((a, b) => b.count - a.count);
  const pricyPub = pubList.filter((p) => p.count >= 3).sort((a, b) => b.spent / b.count - a.spent / a.count)[0];
  const maxMonth = Math.max(...months);
  const maxWd = Math.max(...weekdays);

  return {
    total: rows.length, photos, nights: nights.size, spent, priciest, bigSpender, users, ranking, months, monthsMe, weekdays, record, first,
    photoKing, regular, pubList, pricyPub, untagged,
    topMonth: maxMonth ? months.indexOf(maxMonth) : -1,
    topWeekday: maxWd ? weekdays.indexOf(maxWd) : -1,
  };
}

function rankOf(ranking, id) {
  let lastCount = null, lastRank = 0, mine = null;
  ranking.forEach((u, i) => {
    if (u.count !== lastCount) { lastRank = i + 1; lastCount = u.count; }
    if (u.id === id) mine = lastRank;
  });
  return mine;
}

function computeG(rows) {
  const photos = new Map();
  for (const r of rows) {
    const pi = r.pints || {};
    if (r.user_id && r.user_id === pi.user_id) continue; // Selbstbewertung
    let ph = photos.get(r.pint_id);
    if (!ph) photos.set(r.pint_id, (ph = { id: r.pint_id, owner: pi.user_id, photo_path: pi.photo_path, drunk_at: pi.drunk_at, pub_id: pi.pub_id, scores: [] }));
    ph.scores.push(Number(r.score));
  }
  const list = [...photos.values()].map((p) => ({ ...p, n: p.scores.length, avg: p.scores.reduce((a, b) => a + b, 0) / p.scores.length }));
  const users = new Map();
  for (const p of list) {
    let u = users.get(p.owner);
    if (!u) users.set(p.owner, (u = { id: p.owner, photos: 0, sum: 0 }));
    u.photos++; u.sum += p.avg;
  }
  const board = [...users.values()].map((u) => ({ ...u, avg: u.sum / u.photos })).sort((a, b) => b.avg - a.avg || b.photos - a.photos);
  const best = [...list].sort((a, b) => Number(b.n >= 2) - Number(a.n >= 2) || b.avg - a.avg || b.n - a.n)[0] || null;
  return { list, board, best };
}

async function fetchYearRatings(y) {
  return fetchAll(() => sb.from('g_ratings').select('pint_id, user_id, score, pints!inner(user_id, drunk_at, photo_path, pub_id)')
    .gte('pints.drunk_at', new Date(y, 0, 1).toISOString())
    .lt('pints.drunk_at', new Date(y + 1, 0, 1).toISOString())
    .order('pint_id').order('user_id'));
}

async function fetchYearRows(y) {
  return fetchAll(() => sb.from('pints').select('id, user_id, drunk_at, photo_path, price, pub_id')
    .gte('drunk_at', new Date(y, 0, 1).toISOString())
    .lt('drunk_at', new Date(y + 1, 0, 1).toISOString())
    .order('id'));
}

async function viewStats(alive) {
  const y = state.statsYear;
  const nowY = new Date().getFullYear();
  const [rows, firstRes, gRows, dvRows] = await Promise.all([
    fetchYearRows(y),
    sb.from('pints').select('drunk_at').order('drunk_at', { ascending: true }).limit(1),
    fetchYearRatings(y),
    fetchAll(() => sb.from('super_downvotes').select('pint_id, user_id, pints!inner(user_id, drunk_at)')
      .gte('pints.drunk_at', new Date(y, 0, 1).toISOString()).lt('pints.drunk_at', new Date(y + 1, 0, 1).toISOString())
      .order('pint_id').order('user_id')),
  ]);
  if (firstRes.error) throw firstRes.error;
  await ensureKnown(rows);
  if (!alive()) return;

  const minYear = firstRes.data[0] ? Math.min(new Date(firstRes.data[0].drunk_at).getFullYear(), nowY) : nowY;
  const s = computeStats(rows);
  const leader = s.ranking[0]?.count || 0;
  const maxM = Math.max(1, ...s.months);
  const maxW = Math.max(1, ...s.weekdays);
  const meCount = s.users.get(state.me.id)?.count || 0;
  const topPub = s.pubList[0]?.count || 0;
  const g = computeG(gRows);
  const dvBy = new Map();
  for (const d of dvRows) { const o = d.pints?.user_id; if (o) dvBy.set(o, (dvBy.get(o) || 0) + 1); }
  const shame = [...dvBy.entries()].sort((a, b) => b[1] - a[1])[0];

  // Rang mit Gleichstand
  let lastCount = null, lastRank = 0;
  const ranked = s.ranking.map((u, i) => {
    if (u.count !== lastCount) { lastRank = i + 1; lastCount = u.count; }
    return { ...u, rank: lastRank };
  });
  const medal = (r, c) => (c === 0 ? '–' : ['🥇', '🥈', '🥉'][r - 1] || r);

  let projection = '';
  if (y === nowY && meCount) {
    const start = new Date(y, 0, 1), end = new Date(y + 1, 0, 1);
    const frac = (Date.now() - start) / (end - start);
    const meSpent = s.users.get(state.me.id)?.spent || 0;
    if (frac > 0.02) projection = `<p class="projection">Hochrechnung: Du landest bei <b>~${Math.round(meCount / frac)}</b> Guinness bzw. <b>~${fmtEur(meSpent / frac, 0)}</b> bis Silvester.</p>`;
  }

  const fact = (label, value, sub = '') => `<li><span class="muted small">${label}</span><b>${value}</b>${sub ? `<span class="muted small">${sub}</span>` : ''}</li>`;

  // Pubs: alle der Runde, auch ohne Guinness in diesem Jahr
  const pubStats = new Map(s.pubList.map((p) => [p.id, p]));
  const allPubs = [...state.pubs.values()]
    .map((p) => ({ pub: p, st: pubStats.get(p.id) }))
    .sort((a, b) => (b.st?.count || 0) - (a.st?.count || 0) || a.pub.name.localeCompare(b.pub.name, 'de'));
  const pubsCard = allPubs.length ? `
      <section class="card">
        <h3>Pubs <span class="muted small">${s.untagged ? `${s.untagged} ohne Pub` : ''}</span></h3>
        ${allPubs.some(({ pub }) => hasLoc(pub)) ? '<div class="map" id="pubs-map"></div>' : ''}
        <ul class="pubstats">${allPubs.slice(0, 12).map(({ pub, st }) => {
          const fav = st ? [...st.users.entries()].sort((a, b) => b[1] - a[1])[0] : null;
          return `<li data-href="#/pub/${pub.id}" class="${st ? '' : 'zero'}">
            <span class="pub-main"><span class="name">${esc(pub.name)}${hasLoc(pub) ? '' : ' <small class="muted">· kein Standort</small>'}</span>
              <span class="bar"><i style="width:${st ? (st.count / topPub) * 100 : 0}%"></i></span>
              <small class="muted">${st ? `Ø ${fmtEur(st.spent / st.count)} · am öftesten ${esc(prof(fav[0]).username)}` : `noch kein Guinness in ${y}`}</small></span>
            <b>${st?.count || 0}</b><span class="chev">›</span></li>`;
        }).join('')}</ul>
      </section>` : '';

  $view.innerHTML = `
    <section class="stats">
      <div class="yearnav">
        <button class="icon-btn" data-y="-1" ${y <= minYear ? 'disabled' : ''} aria-label="Vorjahr">‹</button>
        <h1>${y}</h1>
        <button class="icon-btn" data-y="1" ${y >= nowY ? 'disabled' : ''} aria-label="Nächstes Jahr">›</button>
      </div>

      ${meCount ? `<button class="card wrapped-teaser" id="wrapped">
        <span class="attach-icon">${ICON.spark}</span>
        <span><b>Dein Jahresrückblick ${y}</b><small>${y === nowY ? 'Stand heute' : 'Dein Guinness-Jahr in Zahlen'}</small></span>
      </button>` : ''}

      <div class="kpis">
        <div class="kpi"><b>${fmtNum(s.total)}</b><span>Guinness gesamt</span></div>
        <div class="kpi"><b>${fmtNum(s.total * LITERS, s.total * LITERS < 100 ? 1 : 0)}</b><span>Liter</span></div>
        <div class="kpi"><b>${fmtNum(s.nights)}</b><span>Abende</span></div>
        <div class="kpi"><b>${fmtNum(s.photos)}</b><span>Fotos</span></div>
        <div class="kpi"><b>${fmtEurShort(s.spent)}</b><span>ausgegeben</span></div>
        <div class="kpi"><b>${s.total ? fmtEur(s.spent / s.total) : '–'}</b><span>Ø pro Guinness</span></div>
      </div>

      ${s.total === 0 ? `<div class="empty">${pintSvg('big')}<p>In ${y} wurde noch kein Guinness eingetragen.</p></div>${pubsCard}` : `
      <section class="card">
        <h3>Rangliste</h3>
        <ol class="ranking">${ranked.map((u) => {
          const p = prof(u.id);
          return `<li class="${u.id === state.me.id ? 'me' : ''} ${u.count === 0 ? 'zero' : ''}">
            <span class="pos">${medal(u.rank, u.count)}</span>
            ${avatar(p)}
            <span class="rank-main"><span class="name">${esc(p.username)}${u.count ? ` <small class="muted">${fmtEurShort(u.spent)}</small>` : ''}</span>
              <span class="bar"><i style="width:${leader ? (u.count / leader) * 100 : 0}%; --c:${safeColor(p.color)}"></i></span></span>
            <b>${u.count}</b>
          </li>`;
        }).join('')}</ol>
        ${projection}
      </section>

      ${pubsCard}

      ${g.list.length ? `
      <section class="card">
        <h3>Split the G <span class="muted small">${g.list.length} ${g.list.length === 1 ? 'Foto' : 'Fotos'} bewertet</span></h3>
        ${g.best ? `<div class="g-best">
          <img src="${esc(photoUrl(g.best.photo_path))}" alt="" loading="lazy">
          <div><span class="muted small">Bester Split</span><b>${esc(prof(g.best.owner).username)}</b>
            <span class="g-score">★ ${fmtScore(g.best.avg)} <small class="muted">· ${g.best.n} ${g.best.n === 1 ? 'Wertung' : 'Wertungen'} · ${fmtShortDate(g.best.drunk_at)}</small></span></div>
        </div>` : ''}
        <ol class="ranking g-board">${g.board.map((u, i) => {
          const p = prof(u.id);
          return `<li class="${u.id === state.me.id ? 'me' : ''}">
            <span class="pos">${['🥇', '🥈', '🥉'][i] || i + 1}</span>
            ${avatar(p)}
            <span class="rank-main"><span class="name">${esc(p.username)} <small class="muted">${u.photos} ${u.photos === 1 ? 'Foto' : 'Fotos'}</small></span>
              <span class="bar"><i style="width:${(u.avg / 5) * 100}%; --c:${safeColor(p.color)}"></i></span></span>
            <b>${fmtScore(u.avg)}</b>
          </li>`;
        }).join('')}</ol>
      </section>` : ''}

      <section class="card">
        <h3>Pro Monat <span class="legend"><i class="lg-all"></i>alle <i class="lg-me"></i>du</span></h3>
        <div class="months">${s.months.map((v, i) => `
          <div class="mcol" title="${MONTHS_LONG[i]}: ${v} (du: ${s.monthsMe[i]})">
            <div class="mtrack">
              <span class="mval">${v || ''}</span>
              <div class="mbar" style="height:calc((100% - 18px) * ${v / maxM})"><div class="mme" style="height:${v ? (s.monthsMe[i] / v) * 100 : 0}%"></div></div>
            </div>
            <span class="mlab">${MONTHS[i]}</span>
          </div>`).join('')}</div>
      </section>

      <section class="card">
        <h3>Wochentage</h3>
        <ul class="weekdays">${s.weekdays.map((v, i) => `
          <li><span>${WEEKDAYS[i]}</span><span class="bar"><i style="width:${(v / maxW) * 100}%"></i></span><b>${v}</b></li>`).join('')}</ul>
      </section>

      <section class="card">
        <h3>Auszeichnungen</h3>
        <ul class="facts">
          ${s.record ? fact('Rekordabend', `${esc(prof(s.record.id).username)} · ${s.record.count} Guinness`, fmtDay(s.record.day)) : ''}
          ${s.regular ? fact('Stammgast', esc(prof(s.regular.id).username), `an ${s.regular.days.size} Abenden dabei`) : ''}
          ${s.pubList[0] ? fact('Stammlokal', esc(pubName(s.pubList[0].id)), `${s.pubList[0].count} Guinness`) : ''}
          ${s.pricyPub ? fact('Teuerster Pub', esc(pubName(s.pricyPub.id)), `Ø ${fmtEur(s.pricyPub.spent / s.pricyPub.count)}`) : ''}
          ${s.photoKing ? fact('Foto-König:in', esc(prof(s.photoKing.id).username), `${s.photoKing.photos} Fotos`) : ''}
          ${shame ? fact('Schandfleck 💩', esc(prof(shame[0]).username), `${shame[1]} Super-Downvote${shame[1] === 1 ? '' : 's'} kassiert`) : ''}
          ${g.board[0] ? fact('G-Meister:in', esc(prof(g.board[0].id).username), `Ø ${fmtScore(g.board[0].avg)} ★ bei ${g.board[0].photos} ${g.board[0].photos === 1 ? 'Foto' : 'Fotos'}`) : ''}
          ${s.bigSpender?.spent ? fact('Spendierhosen', esc(prof(s.bigSpender.id).username), `${fmtEurShort(s.bigSpender.spent)} ausgegeben`) : ''}
          ${s.priciest && Number(s.priciest.price) > 0 ? fact('Teuerstes Guinness', fmtEur(s.priciest.price), `${esc(prof(s.priciest.user_id).username)} · ${fmtShortDate(s.priciest.drunk_at)}`) : ''}
          ${s.topMonth >= 0 ? fact('Stärkster Monat', MONTHS_LONG[s.topMonth], `${s.months[s.topMonth]} Guinness`) : ''}
          ${s.topWeekday >= 0 ? fact('Lieblingstag', WEEKDAYS_LONG[s.topWeekday], `${s.weekdays[s.topWeekday]} Guinness`) : ''}
          ${s.first ? fact(`Erstes Guinness ${y}`, esc(prof(s.first.user_id).username), fmtDateTime(s.first.drunk_at)) : ''}
        </ul>
      </section>`}
    </section>`;

  $view.querySelectorAll('[data-y]').forEach((b) => {
    b.onclick = () => { state.statsYear += Number(b.dataset.y); route(); };
  });
  $view.querySelectorAll('.pubstats [data-href]').forEach((li) => { li.onclick = () => { location.hash = li.dataset.href; }; });
  const $pm = document.getElementById('pubs-map');
  if ($pm) {
    const top = s.pubList[0]?.id;
    renderMap($pm, allPubs.filter(({ pub }) => hasLoc(pub)).map(({ pub, st }) => ({ ...pub, count: st?.count || 0, hot: pub.id === top, href: `#/pub/${pub.id}` })));
  }
  document.getElementById('wrapped')?.addEventListener('click', () => openWrapped(y, rows));
}

/* ============================================================
   Jahresrückblick
   ============================================================ */
function longestWeekStreak(dayKeys) {
  const weeks = [...new Set([...dayKeys].map((k) => {
    const [y, m, d] = k.split('-').map(Number);
    const dt = new Date(y, m - 1, d, 12);
    dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
    return Math.round(dt.getTime() / (7 * 86400e3));
  }))].sort((a, b) => a - b);
  let best = 0, run = 0, prev = null;
  for (const w of weeks) { run = prev !== null && w === prev + 1 ? run + 1 : 1; best = Math.max(best, run); prev = w; }
  return best;
}

async function buildWrapped(year, rows) {
  if (!rows) rows = await fetchYearRows(year);
  await ensureKnown(rows);
  const s = computeStats(rows);
  const meId = state.me.id;
  const u = s.users.get(meId);
  if (!u) return { year, empty: true };

  const rank = rankOf(s.ranking, meId);
  const activeCount = s.ranking.filter((x) => x.count > 0).length;
  let recordDay = null;
  for (const [day, c] of u.days) if (!recordDay || c > recordDay.c) recordDay = { day, c };
  const favWd = u.weekdays.indexOf(Math.max(...u.weekdays));
  const favMonth = u.months.indexOf(Math.max(...u.months));
  const topPub = [...u.pubs.entries()].sort((a, b) => b[1] - a[1])[0] || null;

  // Guinness-Buddy: mit wem warst du an den meisten Abenden gemeinsam dabei?
  let buddy = null;
  for (const other of s.users.values()) {
    if (other.id === meId) continue;
    let shared = 0;
    for (const k of u.days.keys()) if (other.days.has(k)) shared++;
    if (shared && (!buddy || shared > buddy.shared)) buddy = { id: other.id, shared };
  }

  // Bestes Foto: meiste Sláintes
  let bestPhoto = null;
  const photoRows = u.rows.filter((r) => r.photo_path);
  if (photoRows.length) {
    const counts = new Map();
    for (let i = 0; i < photoRows.length; i += 100) {
      const ids = photoRows.slice(i, i + 100).map((r) => r.id);
      const { data } = await sb.from('cheers').select('pint_id').in('pint_id', ids);
      for (const c of data || []) counts.set(c.pint_id, (counts.get(c.pint_id) || 0) + 1);
    }
    bestPhoto = [...photoRows].sort((a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0) || new Date(b.drunk_at) - new Date(a.drunk_at))[0];
    bestPhoto.cheers = counts.get(bestPhoto.id) || 0;
  }

  // Split the G: eigene bewertete Fotos
  let g = null;
  if (photoRows.length) {
    const ratings = await fetchRatings(photoRows.map((r) => r.id)).catch(() => []);
    const per = new Map();
    for (const r of ratings) {
      if (r.user_id === meId) continue; // Selbstbewertung
      if (!per.has(r.pint_id)) per.set(r.pint_id, []);
      per.get(r.pint_id).push(Number(r.score));
    }
    const rated = photoRows.filter((r) => per.has(r.id)).map((r) => {
      const sc = per.get(r.id);
      return { ...r, n: sc.length, avg: sc.reduce((a, b) => a + b, 0) / sc.length };
    });
    if (rated.length) {
      g = {
        photos: rated.length,
        avg: rated.reduce((a, r) => a + r.avg, 0) / rated.length,
        best: [...rated].sort((a, b) => b.avg - a.avg || b.n - a.n)[0],
      };
    }
  }

  const sorted = [...u.rows].sort((a, b) => new Date(a.drunk_at) - new Date(b.drunk_at));
  return {
    g,
    year, empty: false, name: state.me.username, color: state.me.color,
    count: u.count, liters: u.count * LITERS, spent: u.spent, avg: u.spent / u.count,
    rank, activeCount, top3: s.ranking.filter((x) => x.count > 0).slice(0, 3),
    nights: u.days.size, streak: longestWeekStreak(u.days.keys()),
    recordDay, favWd, favWdCount: u.weekdays[favWd], favMonth, favMonthCount: u.months[favMonth],
    topPub, pubCount: u.pubs.size, buddy, bestPhoto, photos: u.photos,
    first: sorted[0], last: sorted[sorted.length - 1],
    crew: { total: s.total, liters: s.total * LITERS, spent: s.spent, nights: s.nights },
  };
}

function wrappedSlides(w) {
  const name = esc(w.name);
  const slides = [];
  const fass = w.liters / 50;
  slides.push({ bg: 'stout', html: `
    <p class="w-kicker">${esc(GROUP)}</p>
    <div class="w-glass">${pintSvg()}</div>
    <h2 class="w-title">Dein Guinness-Jahr ${w.year}</h2>
    <p class="w-text">${name}, lehn dich zurück. Hier kommt dein Jahr in Zahlen.</p>` });
  slides.push({ bg: 'gold', html: `
    <p class="w-kicker">Getrunken</p>
    <p class="w-big">${fmtNum(w.count)}</p>
    <p class="w-text">Guinness – das sind <b>${fmtNum(w.liters, w.liters < 100 ? 1 : 0)} Liter</b>${fass >= 0.2 ? `, also ${fmtNum(fass, 1)} Fässer à 50 l` : ''}.</p>
    <p class="w-sub">Das erste am ${fmtShortDate(w.first.drunk_at)}, das letzte am ${fmtShortDate(w.last.drunk_at)}</p>` });
  slides.push({ bg: 'cream', html: `
    <p class="w-kicker">Ausgegeben</p>
    <p class="w-big">${fmtEur(w.spent, 0)}</p>
    <p class="w-text">Im Schnitt <b>${fmtEur(w.avg)}</b> pro Guinness.</p>
    <p class="w-sub">Gut investiert. Sláinte!</p>` });
  slides.push({ bg: 'ruby', html: `
    <p class="w-kicker">Rangliste</p>
    <p class="w-big">${w.rank === 1 ? '🥇' : `Platz ${w.rank}`}</p>
    <p class="w-text">${w.rank === 1 ? `Du bist die Nummer 1 der ${esc(GROUP)}!` : `von ${w.activeCount} in der ${esc(GROUP)}.`}</p>
    <ol class="w-podium">${w.top3.map((x, i) => `<li>${['🥇', '🥈', '🥉'][i]} <span>${esc(prof(x.id).username)}</span><b>${x.count}</b></li>`).join('')}</ol>` });
  if (w.recordDay) slides.push({ bg: 'stout', html: `
    <p class="w-kicker">Dein Rekordabend</p>
    <p class="w-big">${w.recordDay.c}</p>
    <p class="w-text">Guinness am <b>${fmtDay(w.recordDay.day)}</b>.</p>
    <p class="w-sub">Was für ein Abend.</p>` });
  slides.push({ bg: 'gold', html: `
    <p class="w-kicker">Dabei</p>
    <p class="w-big">${w.nights}</p>
    <p class="w-text">Abende mit Guinness.${w.streak > 1 ? ` Längste Serie: <b>${w.streak} Wochen</b> am Stück.` : ''}</p>
    <p class="w-sub">Lieblingstag: <b>${WEEKDAYS_LONG[w.favWd]}</b> (${w.favWdCount}) · stärkster Monat: <b>${MONTHS_LONG[w.favMonth]}</b> (${w.favMonthCount})</p>` });
  if (w.topPub) slides.push({ bg: 'cream', html: `
    <p class="w-kicker">Dein Stammlokal</p>
    <p class="w-big w-pub">${esc(pubName(w.topPub[0]))}</p>
    <p class="w-text"><b>${w.topPub[1]}</b> Guinness dort${w.pubCount > 1 ? ` – insgesamt warst du in <b>${w.pubCount} Pubs</b>` : ''}.</p>` });
  if (w.buddy) slides.push({ bg: 'ruby', html: `
    <p class="w-kicker">Dein Guinness-Buddy</p>
    <div class="w-avatar">${avatar(prof(w.buddy.id), 'xl')}</div>
    <p class="w-big w-pub">${esc(prof(w.buddy.id).username)}</p>
    <p class="w-text">An <b>${w.buddy.shared} Abenden</b> wart ihr beide dabei.</p>` });
  if (w.bestPhoto) slides.push({ bg: 'stout', html: `
    <p class="w-kicker">Dein Foto des Jahres</p>
    <img class="w-photo" src="${esc(photoUrl(w.bestPhoto.photo_path))}" alt="">
    <p class="w-text">${w.bestPhoto.cheers ? `<b>${w.bestPhoto.cheers}× Sláinte</b> · ` : ''}${fmtShortDate(w.bestPhoto.drunk_at)}${w.bestPhoto.pub_id ? ` · ${esc(pubName(w.bestPhoto.pub_id))}` : ''}</p>` });
  if (w.g) slides.push({ bg: 'cream', html: `
    <p class="w-kicker">Split the G</p>
    <p class="w-big">${fmtScore(w.g.avg)}<span class="w-star">★</span></p>
    <p class="w-text">Im Schnitt bei <b>${w.g.photos}</b> bewerteten ${w.g.photos === 1 ? 'Foto' : 'Fotos'} – ${G_LABELS[Math.min(5, Math.max(1, Math.floor(w.g.avg + 0.25)))].toLowerCase()}.</p>
    <div class="w-gbest"><img src="${esc(photoUrl(w.g.best.photo_path))}" alt=""><span>Dein bester Split<b>★ ${fmtScore(w.g.best.avg)}</b>${fmtShortDate(w.g.best.drunk_at)}</span></div>` });
  slides.push({ bg: 'gold', html: `
    <p class="w-kicker">Die ganze Crew</p>
    <p class="w-big">${fmtNum(w.crew.total)}</p>
    <p class="w-text">Guinness gemeinsam: <b>${fmtNum(w.crew.liters, 0)} Liter</b> und <b>${fmtEur(w.crew.spent, 0)}</b> an ${w.crew.nights} Abenden.</p>` });
  slides.push({ bg: 'stout', final: true, html: `
    <div class="w-glass">${pintSvg()}</div>
    <h2 class="w-title">Sláinte auf ${w.year + 1}!</h2>
    <p class="w-text">Teile deinen Rückblick mit der Runde.</p>
    <div class="w-actions">
      <button class="btn primary" data-w="share">${ICON.share}<span>Als Bild teilen</span></button>
      <button class="btn ghost" data-w="restart">Nochmal ansehen</button>
    </div>` });
  return slides;
}

async function openWrapped(year, rows) {
  const el = document.createElement('div');
  el.className = 'wrapped';
  el.setAttribute('role', 'dialog');
  el.innerHTML = `<div class="loading">${pintSvg('spin')}</div>`;
  document.body.append(el);
  document.body.classList.add('no-scroll');
  requestAnimationFrame(() => el.classList.add('open'));

  let timer;
  const close = () => {
    clearTimeout(timer);
    el.classList.remove('open');
    document.body.classList.remove('no-scroll');
    setTimeout(() => el.remove(), 250);
  };

  let w;
  try { w = await buildWrapped(year, rows); } catch (e) { close(); return fail(e); }
  if (!el.isConnected) return;
  if (w.empty) {
    el.innerHTML = `<div class="w-slide bg-stout show"><p class="w-kicker">${year}</p><h2 class="w-title">Noch kein Guinness in ${year}</h2><p class="w-text">Das lässt sich ändern.</p></div><button class="w-close" aria-label="Schließen">${ICON.close}</button>`;
    el.querySelector('.w-close').onclick = close;
    return;
  }

  const slides = wrappedSlides(w);
  el.innerHTML = `
    <div class="w-progress">${slides.map(() => '<i><b></b></i>').join('')}</div>
    <button class="w-close" aria-label="Schließen">${ICON.close}</button>
    <div class="w-stage">${slides.map((s, i) => `<section class="w-slide bg-${s.bg}" data-i="${i}">${s.html}</section>`).join('')}</div>`;

  const $slides = [...el.querySelectorAll('.w-slide')];
  const $bars = [...el.querySelectorAll('.w-progress i')];
  let idx = 0;
  const DURATION = 6500;

  const show = (i) => {
    idx = Math.max(0, Math.min(slides.length - 1, i));
    $slides.forEach((s, j) => s.classList.toggle('show', j === idx));
    $bars.forEach((b, j) => { b.className = j < idx ? 'done' : j === idx ? 'now' : ''; b.style.setProperty('--d', `${DURATION}ms`); });
    clearTimeout(timer);
    if (!slides[idx].final) timer = setTimeout(() => show(idx + 1), DURATION);
  };

  el.querySelector('.w-close').onclick = close;
  el.querySelector('.w-stage').addEventListener('click', async (e) => {
    const action = e.target.closest('[data-w]')?.dataset.w;
    if (action === 'share') { e.stopPropagation(); return shareWrapped(w).catch(fail); }
    if (action === 'restart') { e.stopPropagation(); return show(0); }
    if (e.target.closest('button')) return;
    const x = e.clientX / window.innerWidth;
    show(x < 0.3 ? idx - 1 : idx + 1);
  });
  // Wischen
  let sx = null;
  el.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (sx === null) return;
    const dx = e.changedTouches[0].clientX - sx;
    sx = null;
    if (Math.abs(dx) > 50) show(dx < 0 ? idx + 1 : idx - 1);
  });
  document.addEventListener('keydown', function onKey(e) {
    if (!el.isConnected) return document.removeEventListener('keydown', onKey);
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') show(idx + 1);
    if (e.key === 'ArrowLeft') show(idx - 1);
  });
  show(0);
}

// Teilbares Bild (1080 × 1920) mit Canvas zeichnen
async function renderWrappedImage(w) {
  try { await Promise.all([document.fonts.load('800 80px Fraunces'), document.fonts.load('500 40px Inter')]); } catch { /* Fallback-Schrift */ }
  const W = 1080, H = 1920;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const serif = '"Fraunces", Georgia, serif';
  const sans = '"Inter", system-ui, sans-serif';
  const cream = '#efe3c8', gold = '#caa553', muted = '#a89c8b';

  const bg = g.createRadialGradient(W / 2, -200, 100, W / 2, 300, 1500);
  bg.addColorStop(0, '#3b2516'); bg.addColorStop(0.55, '#140c07'); bg.addColorStop(1, '#0b0806');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);

  // Glas
  const glass = new Path2D('M10 4H54C56 14 58 22 56 34L49 88Q48.5 92 45 92H19Q15.5 92 15 88L8 34C6 22 8 14 10 4Z');
  g.save();
  g.translate(W / 2 - 64 * 1.35, 80);
  g.scale(2.7, 2.7);
  g.save(); g.clip(glass);
  const st = g.createLinearGradient(0, 0, 64, 0); st.addColorStop(0, '#120a06'); st.addColorStop(0.55, '#2b150b'); st.addColorStop(1, '#0b0604');
  g.fillStyle = st; g.fillRect(0, 0, 64, 96);
  g.fillStyle = '#f2e7cf'; g.fillRect(0, 0, 64, 19);
  g.restore();
  g.strokeStyle = 'rgba(239,227,200,.45)'; g.lineWidth = 1.2; g.stroke(glass);
  g.restore();

  g.textAlign = 'center';
  g.fillStyle = gold; g.font = `600 34px ${sans}`;
  g.fillText(GROUP.toUpperCase().split('').join(String.fromCharCode(8202)), W / 2, 400);
  g.fillStyle = cream; g.font = `800 92px ${serif}`;
  g.fillText(`Mein Guinness-Jahr`, W / 2, 505);
  g.fillText(String(w.year), W / 2, 608);
  g.fillStyle = muted; g.font = `500 40px ${sans}`;
  g.fillText(w.name, W / 2, 680);

  const tiles = [
    [fmtNum(w.count), 'Guinness'],
    [`${fmtNum(w.liters, w.liters < 100 ? 1 : 0)} l`, 'Liter'],
    [fmtEur(w.spent, 0), 'ausgegeben'],
    [w.rank === 1 ? '🥇 1' : `Platz ${w.rank}`, `von ${w.activeCount}`],
    [String(w.nights), 'Abende'],
    [w.recordDay ? String(w.recordDay.c) : '–', 'am Rekordabend'],
  ];
  const tw = 440, th = 200, gx = 40, x0 = (W - (tw * 2 + gx)) / 2, y0 = 750;
  tiles.forEach(([val, label], i) => {
    const x = x0 + (i % 2) * (tw + gx), y = y0 + Math.floor(i / 2) * (th + 32);
    g.fillStyle = 'rgba(239,227,200,0.06)';
    g.beginPath(); g.roundRect ? g.roundRect(x, y, tw, th, 34) : g.rect(x, y, tw, th); g.fill();
    g.strokeStyle = 'rgba(239,227,200,0.12)'; g.lineWidth = 2; g.stroke();
    g.textAlign = 'left';
    g.fillStyle = cream; g.font = `800 78px ${serif}`;
    g.fillText(val, x + 36, y + 105, tw - 60);
    g.fillStyle = muted; g.font = `500 32px ${sans}`;
    g.fillText(label, x + 38, y + 158, tw - 60);
  });

  g.textAlign = 'center';
  let y = y0 + 3 * (th + 32) + 70;
  const line = (label, value) => {
    g.fillStyle = muted; g.font = `500 32px ${sans}`; g.fillText(label, W / 2, y);
    g.fillStyle = cream; g.font = `700 50px ${serif}`; g.fillText(value, W / 2, y + 62, W - 160);
    y += 135;
  };
  const lines = [];
  if (w.topPub) lines.push(['Stammlokal', pubName(w.topPub[0])]);
  if (w.buddy) lines.push(['Guinness-Buddy', prof(w.buddy.id).username]);
  if (w.g) lines.push(['Split the G', `Ø ${fmtScore(w.g.avg)} ★`]);
  lines.slice(0, 2).forEach(([a, b]) => line(a, b));

  g.fillStyle = gold; g.font = `800 56px ${serif}`;
  g.fillText('Sláinte!', W / 2, H - 70);
  return new Promise((res) => c.toBlob(res, 'image/png'));
}

async function shareWrapped(w) {
  const blob = await renderWrappedImage(w);
  const file = new File([blob], `guinness-jahr-${w.year}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: `Mein Guinness-Jahr ${w.year}` }); } catch (e) { if (e.name !== 'AbortError') throw e; }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Bild gespeichert');
}

/* ============================================================
   Push-Benachrichtigungen
   ============================================================ */
const NOTIFY_PREFS = [
  ['meetup_new', 'Neue Terminvorschläge', true],
  ['meetup_fixed', 'Termin wurde fixiert', true],
  ['meetup_reminder', 'Erinnerung 3 Stunden vor dem Termin', true],
  ['meetup_nag', 'Nachfrage, wenn ich nach 24 h noch nicht abgestimmt habe', true],
  ['pub_live', '„… ist gerade im Pub“ (1× pro Abend & Pub)', true],
  ['comment', 'Kommentare zu meinen Fotos (und wo ich mitkommentiert habe)', true],
  ['downvote', 'Super-Downvote auf meine Fotos 💩', true],
  ['photo', 'Neue Fotos im Feed', false],
];
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!CFG.VAPID_PUBLIC_KEY;
const needsInstallForPush = () => isIOS() && !isStandalone();
function b64urlToBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
function swReady(ms = 6000) {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, rej) => setTimeout(() => rej(new Error('Service Worker nicht bereit – bitte App neu laden.')), ms)),
  ]);
}
async function pushSubscription() {
  if (!pushSupported()) return null;
  const reg = await swReady();
  return reg.pushManager.getSubscription();
}
async function saveSubscription(sub) {
  const j = sub.toJSON();
  const { error } = await sb.from('push_subscriptions').upsert({
    user_id: state.me.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth,
    user_agent: navigator.userAgent.slice(0, 200), last_used: new Date().toISOString(),
  }, { onConflict: 'endpoint' });
  if (error) throw error;
}
async function enablePush() {
  if (!pushSupported()) throw new Error('Dieser Browser unterstützt keine Benachrichtigungen.');
  if (needsInstallForPush()) throw new Error('Am iPhone gehen Benachrichtigungen nur, wenn Sláinte über „Zum Home-Bildschirm“ installiert ist.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Benachrichtigungen wurden nicht erlaubt. Du kannst das in den Einstellungen des Handys ändern.');
  const reg = await swReady();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(CFG.VAPID_PUBLIC_KEY) });
  await saveSubscription(sub);
  lsSet('push-prompt-off', true);
}
async function disablePush() {
  const sub = await pushSubscription();
  if (!sub) return;
  await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe().catch(() => {});
}
// Beim Start: bestehendes Abo auffrischen (Endpunkte können sich ändern)
async function syncPush() {
  try {
    if (!pushSupported() || Notification.permission !== 'granted') return;
    const sub = await pushSubscription();
    if (sub) await saveSubscription(sub);
  } catch (e) { console.warn('Push-Sync', e); }
}
function pushPromptCard() {
  if (!pushSupported() || lsGet('push-prompt-off')) return '';
  if (Notification.permission !== 'default') return '';
  if (needsInstallForPush()) return '';
  return `<section class="card push-prompt" id="push-prompt">
    <button class="icon-btn close" id="push-x" aria-label="Ausblenden">${ICON.close}</button>
    <h3>🔔 Nichts mehr verpassen</h3>
    <p class="muted small">Benachrichtigungen bei neuen Terminen, Erinnerungen und wenn jemand gerade im Pub ist.</p>
    <button class="btn primary sm" id="push-on">Aktivieren</button>
  </section>`;
}

/* ============================================================
   Termine (Abstimmung)
   ============================================================ */
const VOTE = { 2: { icon: '✓', label: 'Dabei' }, 1: { icon: '?', label: 'Vielleicht' }, 0: { icon: '✗', label: 'Nein' } };
const fmtOptDay = (ts) => new Date(ts).toLocaleDateString('de-AT', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtOptTime = (ts) => new Date(ts).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' });
function relDays(ts) {
  const a = new Date(); a.setHours(0, 0, 0, 0);
  const b = new Date(ts); b.setHours(0, 0, 0, 0);
  const d = Math.round((b - a) / 86400e3);
  return d === 0 ? 'heute' : d === 1 ? 'morgen' : d === -1 ? 'gestern' : d > 1 ? `in ${d} Tagen` : `vor ${-d} Tagen`;
}

async function fetchIn(table, cols, key, ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await sb.from(table).select(cols).in(key, ids.slice(i, i + 100));
    if (error) throw error;
    out.push(...data);
  }
  return out;
}

async function loadMeetups() {
  const { data, error } = await sb.from('meetups').select('*').order('created_at', { ascending: false }).limit(60);
  if (error) throw error;
  const options = data.length ? await fetchIn('meetup_options', 'id, meetup_id, starts_at, created_by', 'meetup_id', data.map((m) => m.id)) : [];
  const votes = options.length ? await fetchIn('meetup_votes', 'option_id, user_id, vote', 'option_id', options.map((o) => o.id)) : [];
  const byId = new Map(data.map((m) => [m.id, { ...m, options: [] }]));
  const optById = new Map();
  for (const o of options) { const x = { ...o, votes: [] }; optById.set(o.id, x); byId.get(o.meetup_id)?.options.push(x); }
  for (const v of votes) optById.get(v.option_id)?.votes.push(v);
  for (const m of byId.values()) m.options.sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  state.meetups = [...byId.values()];
  lsSet('cache:meetups', state.meetups);
  updateMeetupBadge();
  return state.meetups;
}

const optCounts = (o) => ({ yes: o.votes.filter((v) => v.vote === 2).length, maybe: o.votes.filter((v) => v.vote === 1).length, no: o.votes.filter((v) => v.vote === 0).length });
const myVoteOn = (o) => o.votes.find((v) => v.user_id === state.me.id)?.vote ?? null;
const fixedOpt = (m) => m.options.find((o) => o.id === m.fixed_option_id) || null;

function meetupKind(m, now = Date.now()) {
  if (m.status === 'cancelled') return 'past';
  if (m.status === 'fixed') {
    const o = fixedOpt(m);
    return o && new Date(o.starts_at).getTime() > now - 8 * 3600e3 ? 'fixed' : 'past';
  }
  return m.options.some((o) => new Date(o.starts_at).getTime() > now - 2 * 3600e3) ? 'open' : 'past';
}
function bestOption(m) {
  const now = Date.now();
  const cands = m.options.filter((o) => new Date(o.starts_at).getTime() > now - 2 * 3600e3);
  let best = null, bc = null;
  for (const o of cands) {
    const c = optCounts(o);
    if (!c.yes && !c.maybe) continue;
    if (!best || c.yes > bc.yes || (c.yes === bc.yes && c.maybe > bc.maybe)) { best = o; bc = c; }
  }
  return best;
}
const needsMyVote = (m) => meetupKind(m) === 'open' && !m.options.some((o) => myVoteOn(o) !== null);

function updateMeetupBadge() {
  const b = $tabbar.querySelector('[data-tab=termine] .badge');
  if (!b || !state.me) return;
  const n = state.meetups.filter(needsMyVote).length;
  b.hidden = !n;
  b.textContent = n;
}

function meetupTeaser() {
  if (!state.me || !state.meetups.length) return '';
  const now = Date.now();
  const next = state.meetups.filter((m) => meetupKind(m) === 'fixed')
    .map((m) => ({ m, o: fixedOpt(m) })).filter((x) => x.o && new Date(x.o.starts_at).getTime() > now - 8 * 3600e3)
    .sort((a, b) => new Date(a.o.starts_at) - new Date(b.o.starts_at))[0];
  const open = state.meetups.filter(needsMyVote).length;
  let html = '';
  if (next) {
    const c = optCounts(next.o);
    html += `<a class="card attach meet-teaser" href="#/termine">
      <span class="attach-icon cal"><small>${new Date(next.o.starts_at).toLocaleDateString('de-AT', { weekday: 'short' }).replace('.', '')}</small><b>${new Date(next.o.starts_at).getDate()}</b></span>
      <span><b>${esc(next.m.title)} · ${relDays(next.o.starts_at)}</b><small>${fmtOptTime(next.o.starts_at)}${next.m.pub_id ? ` · ${esc(pubName(next.m.pub_id))}` : ''} · ${c.yes} dabei</small></span></a>`;
  }
  if (open) html += `<a class="card attach meet-teaser vote" href="#/termine"><span class="attach-icon">🗳️</span><span><b>${open === 1 ? 'Eine Abstimmung wartet' : `${open} Abstimmungen warten`} auf dich</b><small>Wann geht's auf ein Guinness?</small></span></a>`;
  return html;
}

let meetupTimer;
async function onMeetupChange(table, { eventType, new: n }) {
  const fromMe = n?.created_by === state.me?.id || n?.user_id === state.me?.id;
  if (table === 'meetups' && !fromMe && n?.id) {
    await ensureKnown([{ user_id: n.created_by }]);
    if (eventType === 'INSERT') toast(`${prof(n.created_by).username} schlägt einen Termin vor 📅`);
    if (eventType === 'UPDATE' && n.status === 'fixed') toast(`Termin fixiert: ${n.title} 📅`);
  }
  clearTimeout(meetupTimer);
  meetupTimer = setTimeout(async () => {
    try { await loadMeetups(); } catch { return; }
    if (overlayOpen() || document.visibilityState !== 'visible') return;
    const r = currentRoute();
    if (r === 'termine' && !(fromMe && Date.now() - state.lastLocalWrite < 3000)) rerender();
    if (r === 'track' && table === 'meetups') rerender();
  }, 700);
}

function voteButtons(o, disabled = false) {
  const mine = myVoteOn(o);
  return `<span class="vote3">${[2, 1, 0].map((v) => `<button type="button" class="v v${v} ${mine === v ? 'on' : ''}" data-vote="${v}" data-opt="${o.id}" ${disabled ? 'disabled' : ''} aria-label="${VOTE[v].label}" title="${VOTE[v].label}">${VOTE[v].icon}</button>`).join('')}</span>`;
}

function avatarsMini(votes, vote) {
  const list = votes.filter((v) => v.vote === vote);
  return list.map((v) => avatar(prof(v.user_id), 'xs')).join('');
}

function meetupCard(m) {
  const kind = meetupKind(m);
  const mine = m.created_by === state.me.id;
  const creator = prof(m.created_by);
  const pubBit = m.pub_id ? `<a class="pub-ref" href="#/pub/${m.pub_id}">${ICON.pin}${esc(pubName(m.pub_id))}</a>` : '';
  const actions = (extra = '') => `<div class="meet-actions">
      ${extra}
      <button class="btn ghost sm" data-share>${ICON.share}<span>Teilen</span></button>
      ${mine ? `<button class="btn ghost sm danger" data-del>${kind === 'past' ? 'Löschen' : 'Absagen'}</button>` : ''}
    </div>`;

  if (kind === 'fixed') {
    const o = fixedOpt(m);
    const c = optCounts(o);
    const d = new Date(o.starts_at);
    return `<article class="meet fixed" data-m="${m.id}">
      <div class="meet-top">
        <div class="cal-block"><span>${d.toLocaleDateString('de-AT', { weekday: 'short' }).replace('.', '')}</span><b>${d.getDate()}</b><span>${d.toLocaleDateString('de-AT', { month: 'short' }).replace('.', '')}</span></div>
        <div class="meet-head">
          <span class="tag ok">Fixiert · ${relDays(o.starts_at)}</span>
          <h3>${esc(m.title)}</h3>
          <p class="muted small">${fmtOptTime(o.starts_at)} Uhr${pubBit ? ` · ${pubBit}` : ''}</p>
        </div>
      </div>
      ${m.note ? `<p class="meet-note">${esc(m.note)}</p>` : ''}
      <div class="attendees">${avatarsMini(o.votes, 2)}${avatarsMini(o.votes, 1).replace(/class="avatar xs/g, 'class="avatar xs maybe')}<span class="muted small">${c.yes} dabei${c.maybe ? ` · ${c.maybe} vielleicht` : ''}${c.no ? ` · ${c.no} nicht` : ''}</span></div>
      <div class="my-vote"><span class="muted small">Bist du dabei?</span>${voteButtons(o)}</div>
      ${actions(`<button class="btn ghost sm" data-ics>📅<span>Kalender</span></button>${mine ? '<button class="btn ghost sm" data-reopen>Wieder öffnen</button>' : ''}`)}
    </article>`;
  }

  if (kind === 'open') {
    const best = bestOption(m);
    const voters = new Set(m.options.flatMap((o) => o.votes.map((v) => v.user_id)));
    const missing = [...state.profiles.values()].filter((p) => !voters.has(p.id));
    const now = Date.now();
    return `<article class="meet open" data-m="${m.id}">
      <div class="meet-head">
        <span class="tag">Abstimmung</span>
        <h3>${esc(m.title)}</h3>
        <p class="muted small">von ${esc(creator.username)}${pubBit ? ` · ${pubBit}` : ''}</p>
      </div>
      ${m.note ? `<p class="meet-note">${esc(m.note)}</p>` : ''}
      <ul class="opts">${m.options.map((o) => {
        const c = optCounts(o);
        const past = new Date(o.starts_at).getTime() < now - 2 * 3600e3;
        return `<li class="opt ${best && best.id === o.id ? 'best' : ''} ${past ? 'past' : ''}">
          <div class="opt-info">
            <div class="opt-date"><b>${fmtOptDay(o.starts_at)}</b><span>${fmtOptTime(o.starts_at)}</span></div>
            <div class="opt-people">${avatarsMini(o.votes, 2)}${avatarsMini(o.votes, 1).replace(/class="avatar xs/g, 'class="avatar xs maybe')}</div>
            <div class="opt-count"><b>${c.yes}</b>✓${c.maybe ? ` <span>${c.maybe}?</span>` : ''}</div>
          </div>
          <div class="opt-act">${voteButtons(o, past)}${mine && !past ? `<button class="btn sm fix" data-fix="${o.id}">Fixieren</button>` : ''}</div>
        </li>`;
      }).join('')}</ul>
      ${missing.length ? `<p class="muted small missing">Noch nicht abgestimmt: ${missing.map((p) => esc(p.username)).join(', ')}</p>` : ''}
      ${actions('<button class="btn ghost sm" data-addopt>+ Termin</button>')}
    </article>`;
  }

  // vergangen / abgesagt
  const o = fixedOpt(m) || m.options[m.options.length - 1];
  return `<article class="meet past" data-m="${m.id}">
    <div class="meet-head">
      <h3>${esc(m.title)}</h3>
      <p class="muted small">${m.status === 'cancelled' ? 'Abgesagt' : m.status === 'fixed' ? `${o ? fmtOptDay(o.starts_at) : ''} · ${o ? optCounts(o).yes : 0} dabei` : 'Abstimmung abgelaufen'}${pubBit ? ` · ${pubBit}` : ''}</p>
    </div>
    ${mine ? actions() : ''}
  </article>`;
}

function icsFile(m, o) {
  const dt = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const escI = (t) => String(t || '').replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
  const start = new Date(o.starts_at);
  const end = new Date(start.getTime() + 3 * 3600e3);
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Slainte//Guinness//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:slainte-meetup-${m.id}-${o.id}`, `DTSTAMP:${dt(new Date())}`, `DTSTART:${dt(start)}`, `DTEND:${dt(end)}`,
    `SUMMARY:${escI(`🍺 ${m.title}`)}`,
    m.pub_id ? `LOCATION:${escI(pubName(m.pub_id))}` : null,
    `DESCRIPTION:${escI(`${m.note ? `${m.note}\n` : ''}${location.origin + location.pathname}#/termine`)}`,
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean);
  return new File([lines.join('\r\n')], `guinness-${start.toISOString().slice(0, 10)}.ics`, { type: 'text/calendar' });
}

async function shareFileOrDownload(file, title) {
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function shareMeetup(m) {
  const url = `${location.origin}${location.pathname}#/termine`;
  const o = fixedOpt(m);
  const text = m.status === 'fixed' && o
    ? `🍺 ${m.title}: ${fmtOptDay(o.starts_at)}, ${fmtOptTime(o.starts_at)} Uhr${m.pub_id ? ` im ${pubName(m.pub_id)}` : ''}. Bist du dabei?`
    : `🍺 ${m.title} – wann passt's dir? Stimm hier ab:`;
  if (navigator.share) {
    try { await navigator.share({ title: m.title, text, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(`${text} ${url}`); toast('Text kopiert – jetzt z. B. in WhatsApp einfügen'); } catch { toast(url); }
}

function openMeetupEditor() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(today); d.setDate(d.getDate() + i); return d; });
  let pubId = currentPub() || null;
  const custom = [];
  const m = openModal(`
    <h2>Neuer Termin</h2>
    <form class="stack" id="meet-form">
      <label>Titel <input name="title" maxlength="80" placeholder="Guinness-Abend" autocomplete="off"></label>
      <div><span class="field-label">Mögliche Tage</span>
        <div class="day-chips">${days.map((d, i) => `<button type="button" class="day-chip" data-i="${i}"><small>${i === 0 ? 'Heute' : i === 1 ? 'Morgen' : d.toLocaleDateString('de-AT', { weekday: 'short' }).replace('.', '')}</small><b>${d.getDate()}.${d.getMonth() + 1}.</b></button>`).join('')}</div>
      </div>
      <div class="row two">
        <label>Uhrzeit <input type="time" name="time" value="19:00" required></label>
        <label>Pub (optional) <button type="button" class="pick-pub" id="pick-pub">${ICON.pin}<span>${pubId ? esc(pubName(pubId)) : 'Kein Pub'}</span></button></label>
      </div>
      <details class="custom-dates"><summary>Anderes Datum / andere Uhrzeit</summary>
        <div class="row"><input type="datetime-local" name="custom"><button type="button" class="btn sm" id="add-custom">+</button></div>
        <ul class="custom-list" id="custom-list"></ul>
      </details>
      <label>Notiz (optional) <input name="note" maxlength="500" placeholder="z. B. Wer reserviert?"></label>
      <p class="muted small" id="meet-summary">Wähl einen oder mehrere Tage. Bei nur einem Termin ist er gleich fixiert.</p>
      <div class="row">
        <button type="button" class="btn ghost" data-close>Abbrechen</button>
        <button class="btn primary" id="meet-save">Erstellen</button>
      </div>
    </form>`);
  const form = m.el.querySelector('#meet-form');
  const chosen = new Set();
  const optionDates = () => {
    const [hh, mm] = (form.time.value || '19:00').split(':').map(Number);
    const list = [...chosen].map((i) => { const d = new Date(days[i]); d.setHours(hh, mm, 0, 0); return d; });
    return [...list, ...custom].filter((d, i, a) => a.findIndex((x) => x.getTime() === d.getTime()) === i).sort((a, b) => a - b);
  };
  const summary = () => {
    const n = optionDates().length;
    m.el.querySelector('#meet-summary').textContent = !n ? 'Wähl einen oder mehrere Tage. Bei nur einem Termin ist er gleich fixiert.'
      : n === 1 ? 'Ein Termin – wird direkt fixiert, alle sagen nur zu oder ab.' : `${n} Termine zur Abstimmung.`;
    m.el.querySelector('#meet-save').textContent = n === 1 ? 'Termin fixieren' : 'Abstimmung starten';
  };
  m.el.querySelectorAll('.day-chip').forEach((b) => {
    b.onclick = () => { const i = Number(b.dataset.i); chosen.has(i) ? chosen.delete(i) : chosen.add(i); b.classList.toggle('on', chosen.has(i)); summary(); };
  });
  form.time.addEventListener('input', summary);
  const $custom = m.el.querySelector('#custom-list');
  const paintCustom = () => {
    $custom.innerHTML = custom.map((d, i) => `<li>${fmtOptDay(d)} · ${fmtOptTime(d)} <button type="button" class="icon-btn" data-rm="${i}" aria-label="Entfernen">${ICON.close}</button></li>`).join('');
    summary();
  };
  m.el.querySelector('#add-custom').onclick = () => {
    const v = form.custom.value;
    if (!v) return;
    const d = new Date(v);
    if (d < new Date()) return toast('Das liegt in der Vergangenheit', { kind: 'error' });
    custom.push(d); form.custom.value = ''; paintCustom();
  };
  $custom.addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { custom.splice(Number(b.dataset.rm), 1); paintCustom(); } });
  m.el.querySelector('#pick-pub').onclick = () => openPubPicker({
    title: 'Wo trefft ihr euch?', selectedId: pubId,
    onSelect: (id) => { pubId = id; m.el.querySelector('#pick-pub span').textContent = id ? pubName(id) : 'Kein Pub'; },
  });

  form.onsubmit = async (e) => {
    e.preventDefault();
    const dates = optionDates().filter((d) => d.getTime() > Date.now() - 2 * 3600e3);
    if (!dates.length) return toast('Bitte mindestens einen Tag wählen', { kind: 'error' });
    const btn = m.el.querySelector('#meet-save');
    btn.disabled = true;
    state.lastLocalWrite = Date.now();
    try {
      const { data: meet, error } = await sb.from('meetups').insert({
        title: form.title.value.trim() || 'Guinness-Abend',
        note: form.note.value.trim() || null,
        pub_id: pubId, created_by: state.me.id,
      }).select().single();
      if (error) throw error;
      const { data: opts, error: e2 } = await sb.from('meetup_options')
        .insert(dates.map((d) => ({ meetup_id: meet.id, starts_at: d.toISOString(), created_by: state.me.id }))).select();
      if (e2) { await sb.from('meetups').delete().eq('id', meet.id); throw e2; }
      // wer vorschlägt, ist dabei
      await sb.from('meetup_votes').upsert(opts.map((o) => ({ option_id: o.id, user_id: state.me.id, vote: 2 })), { onConflict: 'option_id,user_id' });
      if (opts.length === 1) await sb.from('meetups').update({ status: 'fixed', fixed_option_id: opts[0].id }).eq('id', meet.id);
      m.close();
      toast(opts.length === 1 ? 'Termin fixiert 📅' : 'Abstimmung gestartet 🗳️');
      await loadMeetups();
      if (currentRoute() === 'termine') rerender(); else location.hash = '#/termine';
      const created = state.meetups.find((x) => x.id === meet.id);
      if (created) setTimeout(() => { if (confirm('Gleich mit der Runde teilen (z. B. WhatsApp)?')) shareMeetup(created); }, 400);
    } catch (err) { btn.disabled = false; fail(err); }
  };
  summary();
}

function openAddOption(mt) {
  const m = openModal(`
    <h2>Termin vorschlagen</h2>
    <form class="stack" id="opt-form">
      <label>Datum & Uhrzeit <input type="datetime-local" name="when" required></label>
      <div class="row"><button type="button" class="btn ghost" data-close>Abbrechen</button><button class="btn primary">Hinzufügen</button></div>
    </form>`);
  const f = m.el.querySelector('#opt-form');
  const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(19, 0, 0, 0);
  f.when.value = toLocalInput(d);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const when = new Date(f.when.value);
    if (isNaN(when) || when < new Date()) return toast('Bitte einen Zeitpunkt in der Zukunft', { kind: 'error' });
    state.lastLocalWrite = Date.now();
    const { data, error } = await sb.from('meetup_options').insert({ meetup_id: mt.id, starts_at: when.toISOString(), created_by: state.me.id }).select().single();
    if (error) return fail(error.code === '23505' ? new Error('Diesen Termin gibt es schon') : error);
    await sb.from('meetup_votes').upsert({ option_id: data.id, user_id: state.me.id, vote: 2 }, { onConflict: 'option_id,user_id' });
    m.close();
    toast('Termin hinzugefügt');
    await loadMeetups();
    rerender();
  };
}

async function viewMeetups(alive) {
  const all = await loadMeetups();
  await ensureKnown(all.flatMap((m) => [{ user_id: m.created_by, pub_id: m.pub_id }, ...m.options.flatMap((o) => o.votes)]));
  if (!alive()) return;
  const byKind = { fixed: [], open: [], past: [] };
  for (const m of all) byKind[meetupKind(m)].push(m);
  const startOf = (m) => new Date((fixedOpt(m) || m.options[0])?.starts_at || m.created_at).getTime();
  byKind.fixed.sort((a, b) => startOf(a) - startOf(b));
  byKind.open.sort((a, b) => Number(needsMyVote(b)) - Number(needsMyVote(a)) || b.created_at.localeCompare(a.created_at));
  byKind.past.sort((a, b) => startOf(b) - startOf(a));

  $view.innerHTML = `
    <section class="meetups">
      <div class="page-head"><h1 class="page-title">Termine</h1><button class="btn primary sm" id="new-meet">+ Neuer Termin</button></div>
      ${!all.length ? `<div class="empty">${pintSvg('big')}<p>Noch keine Termine.<br>Schlag den nächsten Guinness-Abend vor!</p></div>` : ''}
      ${byKind.fixed.length ? `<h2 class="sec-title">Fixiert</h2>${byKind.fixed.map(meetupCard).join('')}` : ''}
      ${byKind.open.length ? `<h2 class="sec-title">Abstimmungen</h2>${byKind.open.map(meetupCard).join('')}` : ''}
      ${byKind.past.length ? `<details class="past-wrap"><summary>Vergangen (${byKind.past.length})</summary>${byKind.past.slice(0, 15).map(meetupCard).join('')}</details>` : ''}
    </section>`;

  document.getElementById('new-meet').onclick = () => openMeetupEditor();
  const find = (el) => state.meetups.find((m) => m.id === Number(el.closest('[data-m]')?.dataset.m));

  $view.querySelector('.meetups').addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const m = find(t);
    if (!m) return;

    if (t.dataset.vote !== undefined) {
      const optId = Number(t.dataset.opt);
      const o = m.options.find((x) => x.id === optId);
      const v = Number(t.dataset.vote);
      const prev = myVoteOn(o);
      const next = prev === v ? null : v;
      o.votes = o.votes.filter((x) => x.user_id !== state.me.id);
      if (next !== null) o.votes.push({ option_id: optId, user_id: state.me.id, vote: next });
      t.closest('.meet').outerHTML = meetupCard(m);
      updateMeetupBadge();
      navigator.vibrate?.(12);
      state.lastLocalWrite = Date.now();
      const { error } = next === null
        ? await sb.from('meetup_votes').delete().eq('option_id', optId).eq('user_id', state.me.id)
        : await sb.from('meetup_votes').upsert({ option_id: optId, user_id: state.me.id, vote: next, updated_at: new Date().toISOString() }, { onConflict: 'option_id,user_id' });
      if (error) { fail(error); rerender(); }
      return;
    }
    if (t.dataset.fix) {
      const o = m.options.find((x) => x.id === Number(t.dataset.fix));
      if (!confirm(`${fmtOptDay(o.starts_at)}, ${fmtOptTime(o.starts_at)} Uhr fixieren?`)) return;
      state.lastLocalWrite = Date.now();
      const { error } = await sb.from('meetups').update({ status: 'fixed', fixed_option_id: o.id }).eq('id', m.id);
      if (error) return fail(error);
      toast('Termin fixiert 📅');
      await loadMeetups(); rerender();
      if (confirm('Der Runde Bescheid geben (Teilen)?')) shareMeetup(state.meetups.find((x) => x.id === m.id) || m);
      return;
    }
    if (t.hasAttribute('data-reopen')) {
      state.lastLocalWrite = Date.now();
      const { error } = await sb.from('meetups').update({ status: 'open', fixed_option_id: null }).eq('id', m.id);
      if (error) return fail(error);
      await loadMeetups(); rerender();
      return;
    }
    if (t.hasAttribute('data-addopt')) return openAddOption(m);
    if (t.hasAttribute('data-share')) return shareMeetup(m);
    if (t.hasAttribute('data-ics')) { const o = fixedOpt(m); if (o) shareFileOrDownload(icsFile(m, o), m.title).catch(fail); return; }
    if (t.hasAttribute('data-del')) {
      const past = meetupKind(m) === 'past';
      if (!confirm(past ? 'Termin löschen?' : 'Termin absagen? Alle sehen ihn dann als abgesagt.')) return;
      state.lastLocalWrite = Date.now();
      const { error } = past
        ? await sb.from('meetups').delete().eq('id', m.id)
        : await sb.from('meetups').update({ status: 'cancelled' }).eq('id', m.id);
      if (error) return fail(error);
      toast(past ? 'Gelöscht' : 'Abgesagt');
      await loadMeetups(); rerender();
    }
  });
}

/* ============================================================
   Ansicht: Pub
   ============================================================ */
async function viewPub(alive, arg) {
  const id = Number(arg);
  if (!state.pubs.has(id)) await loadProfiles();
  const pub = state.pubs.get(id);
  if (!pub) { $view.innerHTML = '<div class="card error-card"><h3>Pub nicht gefunden</h3><a class="btn" href="#/stats">Zur Statistik</a></div>'; return; }

  const rows = await fetchAll(() => sb.from('pints').select('id, user_id, drunk_at, price, photo_path').eq('pub_id', id).order('id'));
  const photos = rows.filter((r) => r.photo_path).sort((a, b) => new Date(b.drunk_at) - new Date(a.drunk_at));
  const owners = new Map(photos.map((r) => [r.id, r.user_id]));
  const ratings = (photos.length ? await fetchRatings(photos.map((r) => r.id)) : []).filter((r) => r.user_id !== owners.get(r.pint_id));
  await ensureKnown(rows);
  if (!alive()) return;

  const year = new Date().getFullYear();
  const sorted = [...rows].sort((a, b) => new Date(a.drunk_at) - new Date(b.drunk_at));
  const first = sorted[0], last = sorted[sorted.length - 1];
  const yearCount = rows.filter((r) => new Date(r.drunk_at).getFullYear() === year).length;
  const nights = new Set(rows.map((r) => dayKey(r.drunk_at))).size;
  const avg = rows.length ? sumPrice(rows) / rows.length : 0;
  const regulars = new Map();
  for (const r of rows) regulars.set(r.user_id, (regulars.get(r.user_id) || 0) + 1);
  const board = [...regulars.entries()].sort((a, b) => b[1] - a[1]);
  const lead = board[0]?.[1] || 1;
  const gAvg = ratings.length ? avgOf(ratings) : null;
  const isHere = currentPub() === id;
  const loc = hasLoc(pub);
  const myDist = loc && state.lastPos ? distM(state.lastPos, pub) : null;

  $view.innerHTML = `
    <section class="pubpage">
      <button class="back" id="back">‹ Zurück</button>
      <h1 class="page-title">${esc(pub.name)}</h1>
      <p class="muted small">${rows.length ? `Erstes Guinness ${fmtShortDate(first.drunk_at)}${first && new Date(first.drunk_at).getFullYear() !== year ? ` ${new Date(first.drunk_at).getFullYear()}` : ''} · zuletzt ${ago(last.drunk_at)}` : 'Hier wurde noch kein Guinness eingetragen.'}${myDist != null ? ` · ${fmtDist(myDist)} entfernt` : ''}</p>

      ${loc ? '<div class="map big" id="pub-map"></div>' : `
        <div class="card nomap">${ICON.pin}<span><b>Noch kein Standort</b><small>Bist du gerade dort? Dann speichere ihn mit einem Tipp.</small></span></div>`}
      <div class="row pub-actions">
        ${hasGeo ? `<button class="btn ${loc ? 'ghost' : 'primary'} sm" id="set-loc">${ICON.pin}<span>${loc ? 'Standort neu' : 'Standort hier setzen'}</span></button>` : ''}
        ${loc ? `<a class="btn ghost sm" href="${mapsLink(pub)}" target="_blank" rel="noopener">In Karten öffnen</a>` : ''}
      </div>
      <button class="btn ${isHere ? 'ghost' : 'primary'}" id="here">${isHere ? '✓ Heute dein Pub' : 'Ich bin heute hier'}</button>

      <div class="kpis">
        <div class="kpi"><b>${rows.length}</b><span>Guinness gesamt</span></div>
        <div class="kpi"><b>${yearCount}</b><span>in ${year}</span></div>
        <div class="kpi"><b>${rows.length ? fmtEur(avg) : '–'}</b><span>Ø Preis</span></div>
        <div class="kpi"><b>${last ? fmtEur(last.price) : '–'}</b><span>zuletzt bezahlt</span></div>
        <div class="kpi"><b>${nights}</b><span>Abende</span></div>
        <div class="kpi"><b>${gAvg != null ? `${fmtScore(gAvg)} ★` : '–'}</b><span>Split the G</span></div>
      </div>

      ${board.length ? `<section class="card">
        <h3>Stammgäste</h3>
        <ol class="ranking">${board.map(([uid, c], i) => {
          const p = prof(uid);
          return `<li class="${uid === state.me.id ? 'me' : ''}"><span class="pos">${['🥇', '🥈', '🥉'][i] || i + 1}</span>${avatar(p)}
            <span class="rank-main"><span class="name">${esc(p.username)}</span><span class="bar"><i style="width:${(c / lead) * 100}%; --c:${safeColor(p.color)}"></i></span></span><b>${c}</b></li>`;
        }).join('')}</ol>
      </section>` : ''}

      ${photos.length ? `<section class="card">
        <h3>Fotos <span class="muted small">${photos.length}</span></h3>
        <div class="photo-grid">${photos.slice(0, 12).map((r) => `<a href="${esc(photoUrl(r.photo_path))}" target="_blank" rel="noopener"><img src="${esc(photoUrl(r.photo_path))}" alt="" loading="lazy"></a>`).join('')}</div>
      </section>` : ''}

      <button class="link" id="rename">Pub umbenennen</button>
    </section>`;

  document.getElementById('back').onclick = () => (history.length > 1 ? history.back() : (location.hash = '#/stats'));
  if (loc) renderMap(document.getElementById('pub-map'), [{ ...pub, hot: true }], { zoom: 17, me: state.lastPos && Date.now() - state.lastPos.at < 10 * 60e3 ? state.lastPos : null });

  document.getElementById('set-loc')?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      const pos = await getPosition({ maximumAge: 0 });
      if (pos.acc > 150 && !confirm(`Der Standort ist nur auf ca. ${Math.round(pos.acc)} m genau. Trotzdem speichern?`)) { b.disabled = false; return; }
      await updatePub(id, { lat: pos.lat, lng: pos.lng });
      toast(`📍 Standort für ${pub.name} gespeichert`);
      rerender();
    } catch (err) { b.disabled = false; fail(err); }
  });
  document.getElementById('here').onclick = () => { if (!isHere) chooseCurrentPub(id); };
  document.getElementById('rename').onclick = async () => {
    const name = prompt('Neuer Name für den Pub', pub.name);
    if (!name || name.trim() === pub.name) return;
    if (name.trim().length < 2) return toast('Name zu kurz', { kind: 'error' });
    try { await updatePub(id, { name: name.trim().replace(/\s+/g, ' ') }); toast('Umbenannt'); rerender(); } catch (err) { fail(err); }
  };
}

/* ============================================================
   Ansicht: Ich
   ============================================================ */
async function viewMe(alive) {
  const me = state.me;
  const year = new Date().getFullYear();
  const allRows = await fetchAll(() => sb.from('pints').select('price, drunk_at').eq('user_id', me.id).order('id'));
  if (!alive()) return;
  const yStart = new Date(year, 0, 1);
  const yrRows = allRows.filter((r) => new Date(r.drunk_at) >= yStart);

  const since = new Date(me.created_at).toLocaleDateString('de-AT', { month: 'long', year: 'numeric' });
  $view.innerHTML = `
    <section class="me">
      <div class="me-head">${avatar(me, 'xl')}<div><h1>${esc(me.username)}</h1><p class="muted">${esc(state.session.user.email)} · dabei seit ${since}</p></div></div>

      <div class="kpis">
        <div class="kpi"><b>${allRows.length}</b><span>Guinness insgesamt</span></div>
        <div class="kpi"><b>${yrRows.length}</b><span>in ${year}</span></div>
        <div class="kpi"><b>${fmtEurShort(sumPrice(allRows))}</b><span>insgesamt ausgegeben</span></div>
        <div class="kpi"><b>${fmtEurShort(sumPrice(yrRows))}</b><span>ausgegeben ${year}</span></div>
      </div>

      <section class="card">
        <h3>Meine Guinness</h3>
        <ul class="list" id="my-list"></ul>
        <button class="btn ghost sm" id="my-more" hidden>Mehr anzeigen</button>
      </section>

      <section class="card" id="notif-card">
        <h3>Benachrichtigungen</h3>
        <div id="notif-status" class="notif-status"><span class="muted small">Prüfe …</span></div>
        <ul class="prefs">${NOTIFY_PREFS.map(([k, label, def]) => {
          const on = (me.notify ?? {})[k] ?? def;
          return `<li><label class="toggle"><span>${label}</span><input type="checkbox" data-pref="${k}" ${on ? 'checked' : ''}><i></i></label></li>`;
        }).join('')}</ul>
      </section>

      <section class="card">
        <h3>Profil</h3>
        <form id="profile-form" class="stack">
          <label>Name <input name="username" maxlength="24" minlength="2" required value="${esc(me.username)}"></label>
          <div><span class="field-label">Farbe</span>${colorPicker(me.color)}</div>
          <button class="btn">Speichern</button>
        </form>
      </section>

      <button class="btn ghost danger" id="logout">Abmelden</button>

      <p class="version">Sláinte <b>v${APP_VERSION}</b>${APP_BUILD ? ` · ${new Date(APP_BUILD).toLocaleDateString('de-AT')}` : ''}
        <button class="link" id="check-update">Nach Update suchen</button></p>
    </section>`;

  const $list = document.getElementById('my-list');
  const $more = document.getElementById('my-more');
  const mineById = new Map();
  let offset = 0;
  const PAGE = 20;
  const itemHtml = (p) => `
    <li data-id="${p.id}">
      ${p.photo_path ? `<img class="thumb" src="${esc(photoUrl(p.photo_path))}" alt="" loading="lazy">` : `<span class="thumb none">${pintSvg()}</span>`}
      <span class="li-main"><span>${fmtDateTime(p.drunk_at)}</span>
        <button class="pub-link" data-pub>${ICON.pin}<span>${p.pub_id ? esc(pubName(p.pub_id)) : 'Pub zuordnen'}</span></button>
        ${p.caption ? `<small class="muted">${esc(p.caption)}</small>` : ''}</span>
      <button class="price-btn" data-price aria-label="Preis ändern">${fmtEur(p.price)}</button>
      <button class="icon-btn" data-del aria-label="Löschen">${ICON.trash}</button>
    </li>`;

  async function loadMine() {
    const { data, error } = await sb.from('pints').select('id, drunk_at, photo_path, caption, price, pub_id').eq('user_id', me.id)
      .order('drunk_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + PAGE - 1);
    if (error) throw error;
    await ensureKnown(data);
    if (!alive()) return;
    if (!offset && !data.length) $list.innerHTML = '<li class="muted">Noch nichts eingetragen.</li>';
    for (const p of data) {
      mineById.set(p.id, p);
      $list.insertAdjacentHTML('beforeend', itemHtml(p));
    }
    offset += data.length;
    $more.hidden = data.length < PAGE;
  }
  await loadMine();
  $more.onclick = () => loadMine().catch(fail);

  const repaint = (li, p) => { li.outerHTML = itemHtml(p); };

  $list.addEventListener('click', async (e) => {
    const li = e.target.closest('li');
    const p = li && mineById.get(Number(li.dataset.id));
    if (!p) return;

    if (e.target.closest('[data-price]')) {
      return openPriceEditor({
        title: 'Preis ändern',
        note: `Guinness vom ${fmtDateTime(p.drunk_at)}`,
        value: Number(p.price),
        onSave: async (v) => {
          state.lastLocalWrite = Date.now();
          const { error } = await sb.from('pints').update({ price: v }).eq('id', p.id);
          if (error) throw error;
          p.price = v;
          repaint(li, p);
          toast(`Preis geändert: ${fmtEur(v)}`);
        },
      });
    }

    if (e.target.closest('[data-pub]')) {
      return openPubPicker({
        title: 'Pub für dieses Guinness',
        selectedId: p.pub_id,
        onSelect: async (id) => {
          state.lastLocalWrite = Date.now();
          const { error } = await sb.from('pints').update({ pub_id: id }).eq('id', p.id);
          if (error) throw error;
          p.pub_id = id;
          repaint(li, p);
          toast(id ? `📍 ${pubName(id)}` : 'Pub entfernt');
        },
      });
    }

    if (!e.target.closest('[data-del]')) return;
    if (!confirm(`Guinness vom ${fmtDateTime(p.drunk_at)} löschen?${p.photo_path ? ' Das Foto wird mitgelöscht.' : ''}`)) return;
    try { await deletePint(p); li.remove(); offset = Math.max(0, offset - 1); toast('Gelöscht'); } catch (err) { fail(err); }
  });

  document.getElementById('profile-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const { data, error } = await sb.from('profiles')
      .update({ username: f.username.value.trim(), color: f.color.value })
      .eq('id', me.id).select().single();
    if (error) return fail(error);
    state.me = data;
    lsSet('cache:me', data);
    state.profiles.set(data.id, data);
    toast('Gespeichert');
    rerender();
  };

  document.getElementById('logout').onclick = async () => {
    stopLive();
    try { const sub = await pushSubscription(); if (sub) await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint); } catch { /* egal */ }
    await sb.auth.signOut();
  };

  document.getElementById('check-update').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.textContent = 'Suche …';
    const latest = await latestVersion();
    if (!latest) { btn.textContent = 'Keine Verbindung'; return; }
    if (latest === APP_VERSION) { btn.textContent = 'Du hast die neueste Version ✓'; return; }
    btn.textContent = `v${latest} wird geladen …`;
    reloadToLatest();
  };

  // Benachrichtigungen
  const $ns = document.getElementById('notif-status');
  const paintNotif = async () => {
    if (!pushSupported()) { $ns.innerHTML = '<p class="muted small">Dieser Browser unterstützt keine Benachrichtigungen.</p>'; return; }
    if (needsInstallForPush()) {
      $ns.innerHTML = `<p class="muted small">Am iPhone gehen Benachrichtigungen nur in der installierten App: in Safari <span class="kbd">${ICON.share} Teilen</span> → <b>„Zum Home-Bildschirm“</b>, dann die App von dort öffnen.</p>`;
      return;
    }
    if (Notification.permission === 'denied') {
      $ns.innerHTML = '<p class="muted small">Benachrichtigungen sind für Sláinte blockiert. Erlaube sie in den Einstellungen deines Handys (bzw. Browsers) und lade die App neu.</p>';
      return;
    }
    const sub = await pushSubscription().catch(() => null);
    if (sub && Notification.permission === 'granted') {
      $ns.innerHTML = `<p class="notif-on">✓ Aktiv auf diesem Gerät</p>
        <div class="row"><button class="btn sm" id="push-test">Test senden</button><button class="btn ghost sm" id="push-off">Hier ausschalten</button></div>`;
      document.getElementById('push-test').onclick = async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          await saveSubscription(sub);
          const { data, error } = await sb.functions.invoke('push', { body: { type: 'test' } });
          if (error) throw error;
          toast(data?.sent ? 'Test verschickt – gleich sollte er ankommen 🔔' : 'Kein Gerät erreicht – bitte aus- und wieder einschalten.', data?.sent ? {} : { kind: 'error' });
        } catch (err) { fail(err); } finally { btn.disabled = false; }
      };
      document.getElementById('push-off').onclick = async () => { try { await disablePush(); toast('Auf diesem Gerät ausgeschaltet'); paintNotif(); } catch (err) { fail(err); } };
    } else {
      $ns.innerHTML = '<button class="btn primary" id="push-enable">🔔 Benachrichtigungen aktivieren</button>';
      document.getElementById('push-enable').onclick = async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try { await enablePush(); toast('Benachrichtigungen aktiv 🔔'); paintNotif(); } catch (err) { btn.disabled = false; fail(err); }
      };
    }
  };
  paintNotif();

  document.querySelectorAll('[data-pref]').forEach((cb) => {
    cb.onchange = async () => {
      const notify = { ...Object.fromEntries(NOTIFY_PREFS.map(([k, , d]) => [k, d])), ...(state.me.notify ?? {}), [cb.dataset.pref]: cb.checked };
      const { data, error } = await sb.from('profiles').update({ notify }).eq('id', me.id).select().single();
      if (error) { cb.checked = !cb.checked; return fail(error); }
      state.me = data;
      lsSet('cache:me', data);
    };
  });
}

/* ============================================================
   Version & Updates
   ============================================================ */
async function latestVersion() {
  try {
    const res = await fetch(`version.js?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.text()).match(/APP_VERSION\s*=\s*['"]([^'"]+)['"]/)?.[1] || null;
  } catch { return null; }
}
async function reloadToLatest() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
  } catch { /* egal */ }
  location.reload();
}
let lastUpdateCheck = 0;
async function checkForUpdate() {
  if (Date.now() - lastUpdateCheck < 10 * 60e3 || navigator.onLine === false) return;
  lastUpdateCheck = Date.now();
  const latest = await latestVersion();
  if (latest && latest !== APP_VERSION && !overlayOpen()) {
    toast(`Neue Version v${latest} verfügbar`, { action: { label: 'Neu laden', fn: reloadToLatest } });
  }
}

/* ============================================================
   Start
   ============================================================ */
window.addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  if (state.me && !isNetErr(e.reason)) toast(errMsg(e.reason), { kind: 'error' });
});

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.installPrompt = e;
  if (state.me && currentRoute() === 'track' && !document.getElementById('install-btn') && !overlayOpen()) rerender();
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type !== 'navigate') return;
    try { const u = new URL(e.data.url); if (u.hash && u.hash !== location.hash) location.hash = u.hash; } catch { /* egal */ }
  });
}

async function goOnline() {
  updateNetbar();
  if (!state.me) return;
  if (state.offlineOnly) {
    // offline gestartet: Login jetzt nachholen
    const { data } = await sb.auth.getSession();
    if (!data.session) { state.offlineOnly = false; state.me = null; return route(); }
    state.session = data.session;
    state.offlineOnly = false;
    try { await loadMe(); } catch { /* bleibt beim Cache */ }
    startLive();
  }
  await flushQueue();
  if (currentRoute() === 'track' && !overlayOpen()) rerender();
}

async function init() {
  if (!configured) return route();

  try {
    const { data } = await sb.auth.getSession();
    state.session = data.session;
    if (state.session) await loadMe();
  } catch (e) {
    if (!isNetErr(e)) fail(e);
  }

  // Offline gestartet und Sitzung konnte nicht erneuert werden: mit Cache weiter
  if (!state.session && navigator.onLine === false) {
    const cached = lsGet('cache:me');
    if (cached) {
      state.offlineOnly = true;
      state.me = cached;
      state.session = { user: { id: cached.id, email: '' } };
      useCachedLists();
    }
  }

  sb.auth.onAuthStateChange((event, session) => {
    // Supabase empfiehlt, im Callback keine weiteren Supabase-Aufrufe direkt zu awaiten
    setTimeout(async () => {
      if (event === 'PASSWORD_RECOVERY') openPasswordReset();
      if (!session && state.offlineOnly) return;
      const prev = state.session?.user?.id;
      const next = session?.user?.id;
      state.session = session;
      if (prev !== next) {
        stopLive();
        state.me = null;
        state.profiles = new Map();
        state.pubs = new Map();
        if (session) { try { await loadMe(); } catch (e) { fail(e); } }
        if (!session) location.hash = '';
        if (state.me) { startLive(); flushQueue(); loadMeetups().catch(() => {}); }
        route();
      }
    }, 0);
  });

  window.addEventListener('hashchange', () => route());
  window.addEventListener('online', goOnline);
  window.addEventListener('offline', () => { updateNetbar(); if (currentRoute() === 'track' && !overlayOpen()) rerender(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { flushQueue(); checkForUpdate(); } });
  setTimeout(checkForUpdate, 4000);
  setInterval(() => { if (myQueue().length) flushQueue(); }, 20000);

  if (state.me && !state.offlineOnly) {
    startLive(); flushQueue(); syncPush();
    state.meetups = lsGet('cache:meetups', []) || [];
    loadMeetups().then(() => { if (currentRoute() === 'track' && !overlayOpen()) rerender(); }).catch(() => {});
  }
  route();
}

init();
